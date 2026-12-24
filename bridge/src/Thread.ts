import { DateTime, Duration, Order, Schema } from "effect"

/** T3's own thread id. A subagent's holds percent signs. The pattern keeps it from naming another path. */
export const ThreadId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9:_.%-]{0,499}$/)).pipe(
  Schema.brand("ThreadId"),
)
export type ThreadId = typeof ThreadId.Type

/** Requests T3 answers itself. The user is never asked. */
const INTERNAL_REQUESTS = new Set(["dynamic_tool_call", "auth_refresh"])
/** The states of a run that has not ended, in T3's words. */
export const RUNNING: ReadonlySet<string> = new Set(["preparing", "queued", "starting", "running", "waiting"])

/** Unread threads pile up for weeks. The watch is for what happened since yesterday; the rest is only counted. */
const FRESH = Duration.hours(24)
/** How many threads the user has already read stay in reach, for a follow-up. */
const RECENT = 3

const When = Schema.optional(Schema.NullOr(Schema.DateTimeUtcFromString))

/** The part of T3's thread shell that decides what a thread wants from the user. */
export const Shell = Schema.Struct({
  id: ThreadId,
  projectId: Schema.String,
  title: Schema.String,
  status: Schema.String,
  lineage: Schema.Struct({
    relationshipToParent: Schema.NullOr(Schema.String),
    rootThreadId: Schema.String,
    parentThreadId: Schema.NullOr(Schema.String),
  }),
  delegatedFrom: Schema.optional(Schema.NullOr(Schema.Struct({ threadId: Schema.String }))),
  latestRunId: Schema.NullOr(Schema.String),
  latestRunStartedAt: When,
  latestRunCompletedAt: When,
  latestRunQuiet: Schema.optional(Schema.Boolean),
  activityRunStartedAt: When,
  blockedOnThreadWait: Schema.optional(Schema.Boolean),
  pendingRuntimeRequest: Schema.NullOr(
    Schema.Struct({ id: Schema.String, kind: Schema.String, createdAt: Schema.DateTimeUtcFromString }),
  ),
  pendingBackgroundTasks: Schema.optional(
    Schema.Array(
      Schema.Struct({
        kind: Schema.String,
        awaited: Schema.optional(Schema.Boolean),
        needsUserAction: Schema.optional(Schema.Boolean),
        needsUserActionAt: When,
      }),
    ),
  ),
  settledOverride: Schema.NullOr(Schema.String),
  snoozedUntil: When,
  snoozedAt: When,
  lastVisitedAt: When,
  archivedAt: When,
  deletedAt: When,
  updatedAt: Schema.DateTimeUtcFromString,
})
export interface Shell extends Schema.Schema.Type<typeof Shell> {}

/**
 * What a thread wants from the user.
 *
 * - `asks`: stopped at a question, an approval or something only the user can do
 * - `failed`, `woke`, `done`: ended, or came back from a snooze, since the user last opened it
 * - `working`: a run is going
 * - `waiting`: a run is over or paused until something else finishes
 * - `read`: nothing new
 */
export const State = Schema.Literals(["asks", "failed", "woke", "done", "working", "waiting", "read"])
export type State = typeof State.Type

/**
 * Something only the user can do. `thread` waits for it, which can be a subagent of the thread the user knows. `kind` is
 * T3's kind of request, or `user_action` for something outside T3 such as signing in.
 */
export interface Pending {
  readonly thread: ThreadId
  readonly id: string
  readonly kind: string
  readonly createdAt: DateTime.Utc
}

/**
 * A thread the watch lists. `since` is when it entered its state, and `pending` what it `asks`. A visit at `until` covers
 * all its news.
 */
export interface Listed {
  readonly shell: Shell
  readonly state: State
  readonly since: DateTime.Utc
  readonly until: DateTime.Utc
  readonly pending: Pending | null
}

const isAfter = (a: DateTime.Utc | null | undefined, b: DateTime.Utc | null | undefined): a is DateTime.Utc =>
  a != null && (b == null || DateTime.isGreaterThan(a, b))

const asksUser = (shell: Shell): ReadonlyArray<Pending> => {
  const { id: thread, pendingRuntimeRequest: request, pendingBackgroundTasks = [] } = shell

  return [
    ...(request && !INTERNAL_REQUESTS.has(request.kind) ? [{ thread, ...request }] : []),
    ...pendingBackgroundTasks
      .filter(({ needsUserAction }) => needsUserAction)
      .map((task) => ({ thread, id: "", kind: "user_action", createdAt: task.needsUserActionAt ?? shell.updatedAt })),
  ]
}

/** What T3 itself takes an answer to comes before what happens elsewhere, and then the oldest. */
const byTurn: Order.Order<Pending> = Order.combine(
  Order.mapInput(Order.Boolean, ({ kind }) => kind === "user_action"),
  Order.mapInput(DateTime.Order, ({ createdAt }) => createdAt),
)

const holdsBackgroundWork = (shell: Shell) =>
  shell.status !== "failed" &&
  (shell.pendingBackgroundTasks ?? []).some(
    (task) => task.awaited === true || task.kind === "subagent" || task.kind === "background_task",
  )

/**
 * A top-level thread's state by the rules of T3's own sidebar, or null when the sidebar would not list it.
 * `asked` is all that the thread and its subagents want from the user.
 */
const classify = (shell: Shell, asked: ReadonlyArray<Pending>, now: DateTime.Utc): Listed | null => {
  const ended = shell.latestRunCompletedAt
  // A failure ends a snooze at once. The time it was to last is then no news.
  const failedSince = shell.status === "failed" && isAfter(ended, shell.snoozedAt)
  const snoozed = !failedSince && isAfter(shell.snoozedUntil, now)
  const wokeAt = failedSince || snoozed ? null : shell.snoozedUntil
  // Snoozing a question means "ask me later". Only a newer one ends the snooze.
  const [pending = null] = asked
    .filter(({ createdAt }) => !snoozed || isAfter(createdAt, shell.snoozedAt))
    .toSorted(byTurn)
  const listed = (state: State, entered: DateTime.Utc | null | undefined): Listed => {
    const since = entered ?? shell.updatedAt
    // A thread that ended during its snooze has two pieces of news.
    const news = [ended, wokeAt]

    return {
      shell,
      state,
      since,
      until: news.reduce<DateTime.Utc>((last, at) => (isAfter(at, last) ? at : last), since),
      pending: state === "asks" ? pending : null,
    }
  }

  if (pending) return listed("asks", pending.createdAt)
  if (shell.status === "failed" && isAfter(ended, shell.lastVisitedAt) && !snoozed) return listed("failed", ended)
  if (shell.settledOverride === "settled" || snoozed) return null

  if (RUNNING.has(shell.status))
    return listed(
      shell.blockedOnThreadWait ? "waiting" : "working",
      shell.activityRunStartedAt ?? shell.latestRunStartedAt,
    )
  if (holdsBackgroundWork(shell)) return listed("waiting", ended)
  if (isAfter(wokeAt, shell.lastVisitedAt)) return listed("woke", wokeAt)
  if (
    shell.status === "completed" &&
    !shell.latestRunQuiet &&
    shell.lastVisitedAt &&
    isAfter(ended, shell.lastVisitedAt)
  )
    return listed("done", ended)

  return ended ? listed("read", ended) : null
}

const RANK: Record<State, number> = { asks: 0, failed: 1, woke: 1, done: 1, working: 2, waiting: 3, read: 4 }

/** What needs an answer, then what ended, what is going on and what was read. The newest comes first in each. */
const byAttention: Order.Order<Pick<Listed, "state" | "since">> = Order.combine(
  Order.mapInput(Order.Number, ({ state }) => RANK[state]),
  Order.mapInput(Order.flip(DateTime.Order), ({ since }) => since),
)

/**
 * The threads T3's sidebar would list. Subagents are left out, but what one asks counts for the thread it belongs to.
 * A thread that another machine delegated is listed only while it asks, since its own thread is out of sight here.
 */
export const listed = (shells: ReadonlyArray<Shell>, now: DateTime.Utc): ReadonlyArray<Listed> => {
  const live = shells.filter((shell) => !shell.archivedAt && !shell.deletedAt)
  const byId = new Map(live.map((shell) => [shell.id, shell]))
  const asked = Map.groupBy(live.flatMap(asksUser), ({ thread }) => {
    const shell = byId.get(thread)
    return shell ? ownerOf(shell, byId) : thread
  })

  return live
    .filter((shell) => !isSubagent(shell))
    .flatMap((shell) => classify(shell, asked.get(shell.id) ?? [], now) ?? [])
    .filter(({ shell, state }) => !shell.delegatedFrom || state === "asks")
}

/** At most `rows` threads for a watch, most pressing first, and how many unread ones were left out. */
export const pick = <A extends Pick<Listed, "state" | "since">>(
  all: ReadonlyArray<A>,
  now: DateTime.Utc,
  rows: number,
): { readonly shown: ReadonlyArray<A>; readonly more: number } => {
  const oldest = DateTime.subtractDuration(now, FRESH)
  const sorted = all.toSorted(byAttention)
  const unread = sorted.filter(({ state }) => state !== "read")
  const fresh = unread.filter(({ state, since }) => RANK[state] !== RANK.done || DateTime.isGreaterThan(since, oldest))
  const read = sorted.filter(({ state }) => state === "read").slice(0, RECENT)
  const shown = [...fresh, ...read].slice(0, rows)

  return { shown, more: unread.length - Math.min(fresh.length, rows) }
}

// A fork has a parent too, but it is a thread of the user's own.
const isSubagent = (shell: Shell) => shell.lineage.relationshipToParent === "subagent"

/** The user's own thread a subagent works for. T3 can leave idle subagents out, so a gap falls back to the root. */
const ownerOf = (shell: Shell, byId: ReadonlyMap<string, Shell>): string => {
  let current = shell
  for (let depth = 0; isSubagent(current) && depth < 20; depth++) {
    const parent = byId.get(current.lineage.parentThreadId ?? "")
    if (!parent) return current.lineage.rootThreadId
    current = parent
  }
  return current.id
}
