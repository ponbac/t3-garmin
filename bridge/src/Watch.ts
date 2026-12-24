import { Cache, Context, DateTime, Duration, Effect, Exit, Layer, Schema } from "effect"
import { type Command, commandId, type RequestId } from "./Command.ts"
import { type Machine, MachineName } from "./Machine.ts"
import { Ask, type Picks, shortId, toAnswers, toAsk, wording } from "./Question.ts"
import { BridgeSettings } from "./Settings.ts"
import {
  CommandRefused,
  type Conversation,
  type MachineUnreachable,
  NotAllowed,
  type Overview,
  T3,
  ThreadNotFound,
} from "./T3.ts"
import { type Listed, listed, type Pending, pick, State, ThreadId } from "./Thread.ts"
import { drawable, ends, gist, oneLine, opening, plain, shorten } from "./WatchText.ts"

// The answers cross Bluetooth, so the list stays near 4 KB, and a message near 2 KB.
const ROWS = 12
const TITLE = 72
const OPENING = 130
const MESSAGE = 1400

/** What a thread is called and how it stands. `since` is in seconds, the watch's own unit. */
const Heading = {
  machine: MachineName,
  thread: ThreadId,
  state: State,
  title: Schema.String,
  project: Schema.String,
  since: Schema.Int,
}

/**
 * A thread as one card on the watch. When its text is the whole of what the thread asks, `asks` is the id of that
 * `Ask`, so that the watch knows whether the page still asks the same.
 */
export const Card = Schema.Struct({ ...Heading, text: Schema.String, asks: Schema.NullOr(Schema.String) })
export interface Card extends Schema.Schema.Type<typeof Card> {}

/**
 * Every thread worth a look, most pressing first. `more` counts the unread ones left out. A machine in `away` gave no
 * answer, so its threads are unknown.
 */
export const Deck = Schema.Struct({
  away: Schema.Array(MachineName),
  more: Schema.Int,
  cards: Schema.Array(Card),
})
export interface Deck extends Schema.Schema.Type<typeof Deck> {}

/**
 * One thread to read and answer. `ask` holds the questions the watch can answer. `replies` are the phrases it may send
 * when there are none. With neither, the thread can only be answered in T3 Code. `run` is the newest run, and
 * a visit `at` that time covers all its news.
 */
export const Page = Schema.Struct({
  ...Heading,
  text: Schema.String,
  at: Schema.DateTimeUtcFromString,
  run: Schema.NullOr(Schema.String),
  ask: Schema.NullOr(Ask),
  replies: Schema.Array(Schema.String),
  settles: Schema.Boolean,
})
export interface Page extends Schema.Schema.Type<typeof Page> {}

export interface Interface {
  readonly deck: () => Effect.Effect<Deck>
  readonly page: (
    machine: MachineName,
    thread: ThreadId,
  ) => Effect.Effect<Page, MachineUnreachable | NotAllowed | ThreadNotFound>
  /** Answers all the questions of one request, named by the `id` and the `thread` its page gave. */
  readonly answer: (thread: Target, ask: string, picks: Picks) => Effect.Effect<void, Failure>
  /**
   * Sends one of the phrases in the settings. A thread that is busy gets it when its run is over. Refused when the
   * thread has gone on since `run`, for the user has not seen what "approved" would then approve, or when another
   * message waits in the queue, which it would come after. A reply that arrived is not refused when it is sent again.
   */
  readonly reply: (thread: Target, run: Page["run"], text: string) => Effect.Effect<void, Failure>
  /** Takes the thread off the list, unless it has gone on since `run`. */
  readonly settle: (thread: Target, run: string) => Effect.Effect<void, Failure>
  /** Marks what the thread said until `at` as read in T3, on every device. */
  readonly open: (thread: Target, at: Page["at"]) => Effect.Effect<void, Failure>
}

/** The thread something is done to, and the press that did it. Repeating a request does nothing more. */
export interface Target {
  readonly machine: MachineName
  readonly thread: ThreadId
  readonly request: RequestId
}

/** What decides a card's text. */
interface CardText extends Pick<Target, "machine" | "thread"> {
  readonly latest: string | null
  readonly updatedAt: number
  readonly pending: Pending | null
}

interface Answer extends Pick<Target, "machine" | "thread"> {
  readonly ask: string
  readonly picks: Picks
}

type Failure = MachineUnreachable | NotAllowed | ThreadNotFound | CommandRefused

/** Everything the watch can ask for, across all machines. */
export class Watch extends Context.Service<Watch, Interface>()("@t3-garmin/Watch") {}

const seconds = (at: DateTime.Utc) => Math.floor(DateTime.toEpochMillis(at) / 1000)

/** The states in which T3 settles a thread. In the others something still runs or waits. */
const ENDED: ReadonlySet<State> = new Set(["failed", "woke", "done", "read"])

/** The agent's last words. Those of an earlier run say so, or a reply would seem to be about them. */
const lastWords = ({ messages, current }: Conversation, latest: string | null) => {
  const last = messages.findLast(({ role, text }) => role === "assistant" && text)
  if (!last) return ""

  const isNew = last.runId === latest || (current !== null && last.runId === current)

  return isNew ? last.text : `Nothing from this run. Earlier:\n\n${last.text}`
}

/** What a thread says or asks: `card` in one line, and `page` in full unless `ask` holds the text. */
const look = (conversation: Conversation, latest: string | null, pending: Pending | null, writes: boolean) => {
  if (!pending || pending.kind === "user_action") {
    // What the user has to do is in the words of whoever waits for it, which can be a subagent with runs of its own.
    const words = lastWords(conversation, pending ? conversation.run : latest)
    const hint = pending
      ? "\n\nWaits for you to do this."
      : conversation.isQueued
        ? "\n\nAnother message waits in the queue. Go on in T3 Code."
        : ""
    return { card: opening(words, OPENING), page: ends(plain(words).text, MESSAGE) + hint, ask: null, asks: null }
  }
  const request = conversation.requests.find(({ id }) => id === pending.id)
  if (!request) {
    const text = `${pending.kind === "user_input" ? "Asks a question" : "Wants your approval"}. Answer in T3 Code.`
    return { card: text, page: text, ask: null, asks: null }
  }
  const questions = request.questions.map((question) => wording(question).text)
  const card = gist(questions[0] ?? "", OPENING)
  const ask = writes ? toAsk(request, pending.thread) : null
  const isWholeOnCard = ask?.questions.length === 1 && ask.questions.every(({ text }) => oneLine(text) === card)

  return {
    card,
    page: ask ? "" : `${ends(questions.join("\n"), MESSAGE)}\n\nAnswer in T3 Code.`,
    ask,
    asks: isWholeOnCard ? ask.id : null,
  }
}

export const layer = Layer.effect(
  Watch,
  Effect.gen(function* () {
    const settings = yield* BridgeSettings
    const t3 = yield* T3
    const machines = new Map(settings.machines.map((machine) => [machine.name, machine]))

    const machineNamed = (name: MachineName): Effect.Effect<Machine, ThreadNotFound> => {
      const machine = machines.get(name)
      return machine ? Effect.succeed(machine) : Effect.fail(new ThreadNotFound({ message: "No such machine" }))
    }

    const scope = yield* Effect.scope
    const overviews = yield* Cache.makeWith(
      (name: MachineName) =>
        machineNamed(name).pipe(
          Effect.flatMap(t3.overview),
          Effect.tapError(({ message }) => Effect.logInfo(message)),
        ),
      {
        capacity: machines.size,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.seconds(2) : Duration.infinity),
      },
    )

    const heading = (machine: Machine, item: Listed, projects: Overview["projects"]) => ({
      machine: machine.name,
      thread: item.shell.id,
      state: item.state,
      title: shorten(drawable(item.shell.title).text, TITLE) || "Untitled",
      project: shorten(projects.get(item.shell.projectId) ?? "", 28),
      since: seconds(item.since),
    })

    // A failure is not kept: the next look tries again.
    const keepFor = (time: Duration.Duration) => (exit: Exit.Exit<unknown, unknown>) =>
      Exit.isSuccess(exit) ? time : Duration.zero

    // A thread's text only changes with its `updatedAt`, so the deck reads each version once.
    const cardTexts = yield* Cache.makeWith(
      ({ machine: name, thread, latest, pending }: CardText) =>
        Effect.gen(function* () {
          const machine = yield* machineNamed(name)
          const { card, asks } = look(yield* t3.conversation(machine, thread), latest, pending, machine.writes)
          return { text: card, asks }
        }),
      { capacity: 100, timeToLive: keepFor(Duration.hours(1)) },
    )

    // T3 forgets a question some time after its answer. A retry must still build the same command, for T3 to see that
    // it was done.
    const answers = yield* Cache.makeWith(
      ({ machine: name, thread, ask, picks }: Answer) =>
        Effect.gen(function* () {
          const { requests } = yield* t3.conversation(yield* machineNamed(name), thread)
          const request = requests.find(({ id }) => shortId(id) === ask)
          const picked = request && toAsk(request, thread) ? toAnswers(request, picks) : null
          if (!request || !picked) return yield* new CommandRefused({ message: "The thread does not ask this" })
          return { requestId: request.id, answers: picked }
        }),
      { capacity: 100, timeToLive: keepFor(Duration.minutes(5)) },
    )

    const find = Effect.fnUntraced(function* (machine: Machine, thread: ThreadId) {
      const { shells, projects, sequence } = yield* t3.overview(machine)
      const item = listed(shells, yield* DateTime.now).find(({ shell }) => shell.id === thread)
      if (!item) return yield* new ThreadNotFound({ message: "No longer listed" })
      const conversation = yield* t3.conversation(machine, item.pending?.thread ?? thread)
      // T3 gives a thread's state and its text one after the other. A run that starts in between would make the last
      // one's words look like its own. A thread at work changes all the time, so there only a new run counts.
      const isOneMoment =
        conversation.sequence <= sequence || (!ENDED.has(item.state) && conversation.run === item.shell.latestRunId)

      return { item, projects, conversation, isOneMoment }
    })

    const read = Effect.fnUntraced(function* (machine: Machine, thread: ThreadId) {
      const first = yield* find(machine, thread)
      const { item, projects, conversation, isOneMoment } = first.isOneMoment ? first : yield* find(machine, thread)
      const { state, pending, shell, until } = item
      const { page: text, ask } = look(conversation, shell.latestRunId, pending, machine.writes)
      const { run, isBusy, isQueued } = conversation
      const acts = machine.writes && isOneMoment

      return {
        ...heading(machine, item, projects),
        text,
        at: until,
        run,
        ask,
        replies: acts && !pending && !isQueued ? settings.replies : [],
        settles: acts && run !== null && ENDED.has(state) && !isBusy,
      } satisfies Page
    })

    const write = Effect.fnUntraced(function* (
      { machine: name, thread, request }: Target,
      toCommand: (machine: Machine, target: Pick<Command, "commandId" | "threadId">) => Effect.Effect<Command, Failure>,
    ) {
      const machine = yield* machineNamed(name)
      if (!machine.writes) return yield* new NotAllowed({ message: "Only reading is allowed on this machine" })
      const command = yield* toCommand(machine, { commandId: commandId(request), threadId: thread })
      yield* t3.send(machine, command)
      // The next look must show what this changed.
      yield* Cache.invalidate(overviews, name)
      yield* Effect.logInfo("sent").pipe(Effect.annotateLogs({ machine: name, command: command.type, request }))
    })

    return Watch.of({
      deck: Effect.fn("Watch.deck")(function* () {
        const now = yield* DateTime.now
        const answers = yield* Effect.forEach(
          settings.machines,
          (machine) =>
            Cache.get(overviews, machine.name).pipe(
              Effect.map(({ shells, projects }) => ({
                machine,
                found: listed(shells, now).map((item) => ({ ...item, machine, projects })),
              })),
              // A machine that is off would hold up every look until its request times out. So the deck takes the last
              // word on it, and asks again behind the answer.
              Effect.catch(() =>
                Cache.refresh(overviews, machine.name).pipe(
                  Effect.ignore,
                  Effect.forkIn(scope),
                  Effect.as({ machine, found: null }),
                ),
              ),
            ),
          { concurrency: "unbounded" },
        )
        const { shown, more } = pick(
          answers.flatMap(({ found }) => found ?? []),
          now,
          ROWS,
        )
        const cards = yield* Effect.forEach(
          shown,
          ({ machine, projects, ...item }) =>
            Cache.get(cardTexts, {
              machine: machine.name,
              thread: item.pending?.thread ?? item.shell.id,
              latest: item.shell.latestRunId,
              updatedAt: DateTime.toEpochMillis(item.shell.updatedAt),
              pending: item.pending,
            }).pipe(
              // The card still says which thread it is and what it wants.
              Effect.orElseSucceed(() => ({ text: "", asks: null })),
              Effect.map((said) => ({ ...heading(machine, item, projects), ...said })),
            ),
          { concurrency: 4 },
        )

        return {
          away: answers.flatMap(({ machine, found }) => (found ? [] : [machine.name])),
          more,
          cards,
        }
      }),

      page: Effect.fn("Watch.page")(function* (name, thread) {
        return yield* read(yield* machineNamed(name), thread)
      }),

      answer: Effect.fn("Watch.answer")(({ request, ...target }, ask, picks) =>
        write({ ...target, request }, (_, ids) =>
          Cache.get(answers, { ...target, ask, picks }).pipe(
            Effect.map((answer) => ({ type: "runtime-request.respond", ...ids, ...answer }) as const),
          ),
        ),
      ),

      reply: Effect.fn("Watch.reply")((target, run, text) =>
        write(target, (machine, ids) =>
          Effect.gen(function* () {
            if (!settings.replies.includes(text))
              return yield* new CommandRefused({ message: "Not one of the replies in the settings" })
            // The reply itself starts a run, so one that arrived is let through for T3 to answer from its receipt.
            const conversation = yield* t3.conversation(machine, target.thread)
            const isAsSeen = conversation.run === run && !conversation.isQueued
            if (!isAsSeen && !conversation.messages.some(({ id }) => id === ids.commandId))
              return yield* new CommandRefused({ message: "The thread has gone on" })

            return {
              type: "message.dispatch",
              ...ids,
              messageId: ids.commandId,
              text,
              attachments: [],
              dispatchMode: { type: "queue_after_active" },
              createdBy: "user",
              creationSource: "mobile",
            }
          }),
        ),
      ),

      settle: Effect.fn("Watch.settle")((target, run) =>
        write(target, (_, ids) => Effect.succeed({ type: "thread.settle", ...ids, expectedLatestRunId: run })),
      ),

      open: Effect.fn("Watch.open")((target, at) =>
        write(target, (_, ids) =>
          Effect.succeed({
            type: "thread.visit",
            ...ids,
            visitedAt: at,
            opened: true,
          }),
        ),
      ),
    })
  }),
)
