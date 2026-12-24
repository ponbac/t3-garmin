import { BunHttpServer, BunSocket } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Context, DateTime, Effect, Layer, Redacted, Ref, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse, HttpRouter, HttpServer } from "effect/http"
import { TestClock } from "effect/testing"
import { served } from "../src/Api.ts"
import { MachineName } from "../src/Machine.ts"
import { shortId } from "../src/Question.ts"
import { BridgeSettings } from "../src/Settings.ts"
import { layer as t3 } from "../src/T3.ts"
import { ThreadId } from "../src/Thread.ts"
import { Deck, layer as watch, Page } from "../src/Watch.ts"
import { conversation, ENDED, FakeT3, layer as fakeT3, type State, TOKEN } from "./fake-t3.ts"
import { ago, NOW, wireShell } from "./shell.ts"

const KEY = "f".repeat(64)
const REQUEST_ID = `runtime-request:${"x".repeat(200)}`

const options = [
  { label: "Merge it (Recommended)", description: "CI is green." },
  { label: "Wait", description: "Wait", value: "wait-for-me" },
]
const asking = (questions: ReadonlyArray<object>, isVisible = true) =>
  conversation("Before", { asked: [{ type: "user_input_request", requestId: REQUEST_ID, questions }], isVisible })
const one = { id: "merge", header: "Question", question: "Should I **merge** it?", options }
const several = { id: "also", header: "Also", question: "What else?", options, multiSelect: true }

/** What T3 calls the thread of a delegated task. */
const HELPER = `thread:delegated-task:command%3Amcp%3A${"8".repeat(36)}%3Adelegate-task%3A${"5".repeat(36)}`

const asks = { pendingRuntimeRequest: { id: REQUEST_ID, kind: "user_input", createdAt: ago(0.1) }, status: "waiting" }

const held: State = {
  sequence: 1,
  next: {},
  token: TOKEN,
  threads: [wireShell("read-one"), wireShell("done-one", { lastVisitedAt: ago(5) }), wireShell("asks-one", asks)],
  conversations: {
    "read-one": conversation("Old news."),
    "done-one": conversation("The **fix** is up."),
    "asks-one": asking([one]),
  },
  commands: [],
  refusal: null,
}

/** The bridge in front of a T3 the watch may write to, the same T3 only for reading, and a machine that is off. */
const bridge = Layer.effectContext(
  Effect.gen(function* () {
    const state = yield* Ref.make(held)
    const serverOn = BunHttpServer.layer({ hostname: "127.0.0.1", port: 0 })
    const upstream = yield* Layer.build(
      HttpRouter.serve(fakeT3, { disableLogger: true, routerConfig: { maxParamLength: 512 } }).pipe(
        Layer.provideMerge(serverOn),
        Layer.provide(Layer.succeed(FakeT3, state)),
      ),
    )
    const url = yield* HttpServer.addressFormattedWith(Effect.succeed).pipe(Effect.provide(upstream))
    const machine = (name: string, at: string, writes: boolean) => ({
      name: MachineName.make(name),
      url: at,
      token: Redacted.make(TOKEN),
      writes,
    })
    const settings = BridgeSettings.of({
      watchKey: Redacted.make(KEY),
      port: 1024,
      machines: [
        machine("writes", url, true),
        machine("reads", url, false),
        machine("studio", "http://127.0.0.1:1", true),
      ],
      replies: ["continue"],
    })
    const running = yield* Layer.build(
      served.pipe(
        Layer.provide(watch),
        // The test client below points at the bridge, so T3 gets a client of its own.
        Layer.provide(t3.pipe(Layer.provide([FetchHttpClient.layer, BunSocket.layerWebSocketConstructor]))),
        Layer.provide(Layer.succeed(BridgeSettings, settings)),
        Layer.provideMerge(BunHttpServer.layerTest),
      ),
    )

    return Context.add(running, FakeT3, state)
  }),
)

type Method = "GET" | "POST"

const send = (method: Method, path: string, body?: object, key = KEY) =>
  HttpClient.execute(
    HttpClientRequest.make(method)(`/v1/threads${path}`).pipe(
      HttpClientRequest.bearerToken(key),
      body ? HttpClientRequest.bodyJsonUnsafe(body) : (request) => request,
    ),
  )
const call = Effect.fnUntraced(function* (method: Method, path: string, body?: object, key?: string) {
  const response = yield* send(method, path, body, key)
  return { status: response.status, body: yield* response.json }
})
const deckOf = send("GET", "").pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Deck)))
const pageOf = (path: string) => send("GET", path).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Page)))
const commands = FakeT3.pipe(
  Effect.flatMap(Ref.get),
  Effect.map((state) => state.commands),
)
const change = (changes: Partial<State>) =>
  FakeT3.pipe(Effect.flatMap(Ref.update((state) => ({ ...state, ...changes }))))

const test = (name: string, body: Effect.Effect<void, unknown, HttpClient.HttpClient | FakeT3>) =>
  it.effect(name, () =>
    TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(NOW))).pipe(
      Effect.andThen(body),
      Effect.provide(bridge),
    ),
  )

describe("reading", () => {
  test(
    "the deck joins the machines, and names the one that did not answer",
    Effect.gen(function* () {
      const deck = yield* deckOf

      expect(deck.away).toEqual(["studio"])
      expect(deck.cards.map(({ machine, state, text }) => [machine, state, text])).toEqual([
        ["writes", "asks", "Should I merge it?"],
        ["reads", "asks", "Should I merge it?"],
        ["writes", "done", "The fix is up."],
        ["reads", "done", "The fix is up."],
        ["writes", "read", "Old news."],
        ["reads", "read", "Old news."],
      ])
      expect(deck.cards[0]).toMatchObject({ project: "harbor", since: Date.parse(ago(0.1)) / 1000 })
    }),
  )

  test(
    "a card tells which question it shows, so the watch can see that the page asks another",
    Effect.gen(function* () {
      const [card] = (yield* deckOf).cards

      expect(card?.asks).toBe((yield* pageOf("/writes/asks-one")).ask?.id)
      expect(card?.asks).toEqual(expect.any(String))
    }),
  )

  test(
    "a text that could not be read once is there at the next look",
    Effect.gen(function* () {
      const doneText = deckOf.pipe(Effect.map(({ cards }) => cards.find(({ state }) => state === "done")?.text))
      const { "done-one": _, ...rest } = held.conversations
      yield* change({ conversations: rest })
      expect(yield* doneText).toBe("")

      yield* change({ conversations: held.conversations })
      expect(yield* doneText).toBe("The fix is up.")
    }),
  )

  test(
    "a token T3 no longer takes shows as a machine out of reach, and as not allowed on a thread",
    Effect.gen(function* () {
      yield* change({ token: "another" })

      expect((yield* deckOf).away).toEqual(["writes", "reads", "studio"])
      expect((yield* call("GET", "/writes/done-one")).status).toBe(403)
    }),
  )

  test(
    "a card with only a part of the question does not count as having shown it",
    Effect.gen(function* () {
      yield* change({ conversations: { "asks-one": asking([one, several]) } })
      expect((yield* deckOf).cards[0]).toMatchObject({ text: "Should I merge it?", asks: null })
    }),
  )

  test(
    "a long message keeps its end, where agents ask",
    Effect.gen(function* () {
      const text = `The fix is up.${" It has a test.".repeat(200)}\n\nMerge it?`
      yield* change({ threads: [wireShell("done-one", {})], conversations: { "done-one": conversation(text) } })

      expect((yield* pageOf("/writes/done-one")).text).toMatch(
        /^The fix is up\.[^]*\(more in T3 Code\)[^]*\nMerge it\?$/,
      )
    }),
  )

  test(
    "what an earlier run said is not passed off as the last one's",
    Effect.gen(function* () {
      const failed = wireShell("done-one", { status: "failed", latestRunId: "run-2", lastVisitedAt: ago(5) })
      yield* change({
        threads: [failed],
        conversations: { "done-one": conversation("Merge it?", { runs: [ENDED, ENDED] }) },
      })

      const text = "Nothing from this run. Earlier:\nMerge it?"
      expect(yield* pageOf("/writes/done-one")).toMatchObject({ state: "failed", run: "run-2", text })
    }),
  )

  test(
    "what a run says is its own while a message waits behind it, and a reply would come after that",
    Effect.gen(function* () {
      yield* change({
        threads: [wireShell("done-one", { status: "queued", latestRunId: "run-2" })],
        conversations: { "done-one": conversation("On it.", { runs: [{ status: "running" }, { status: "queued" }] }) },
      })
      expect(yield* pageOf("/writes/done-one")).toMatchObject({
        state: "working",
        text: "On it.\n\nAnother message waits in the queue. Go on in T3 Code.",
        replies: [],
      })
    }),
  )

  test(
    "words from before T3 knew the thread are not those of a run that failed without any",
    Effect.gen(function* () {
      const imported = conversation("Shall I deploy?", { from: null })
      const failed = wireShell("done-one", { status: "failed", lastVisitedAt: ago(5) })
      yield* change({ threads: [failed], conversations: { "done-one": imported } })

      expect((yield* pageOf("/writes/done-one")).text).toMatch(/^Nothing from this run\./)
    }),
  )

  test(
    "a run that starts while a page is read is not taken for the one whose words it shows",
    Effect.gen(function* () {
      const goesOn: Partial<State> = {
        sequence: 2,
        threads: [wireShell("done-one", { status: "running", latestRunId: "run-2" })],
        conversations: {
          "done-one": conversation("Merge it?", { runs: [ENDED, { status: "running" }], sequence: 2 }),
        },
      }
      yield* change({ next: goesOn })
      const text = "Nothing from this run. Earlier:\nMerge it?"
      expect(yield* pageOf("/writes/done-one")).toMatchObject({ state: "working", run: "run-2", text })

      // Here the list never learns of the run, so nothing can be sent.
      yield* change({ threads: held.threads, sequence: 1 })
      expect(yield* pageOf("/writes/done-one")).toMatchObject({ state: "done", replies: [], settles: false })
    }),
  )

  test(
    "a thread at work can be replied to, though it changes all the time",
    Effect.gen(function* () {
      yield* change({
        threads: [wireShell("done-one", { status: "running" })],
        conversations: { "done-one": conversation("On it.", { runs: [{ status: "running" }], sequence: 9 }) },
      })
      expect(yield* pageOf("/writes/done-one")).toMatchObject({ state: "working", replies: ["continue"] })
    }),
  )

  test(
    "a thread can be settled only when it ended, and only by the name of its last run",
    Effect.gen(function* () {
      const settles = (changes: Parameters<typeof wireShell>[1], options?: Parameters<typeof conversation>[1]) =>
        change({
          threads: [wireShell("done-one", changes)],
          conversations: { "done-one": conversation("The fix is up.", options) },
        }).pipe(
          Effect.andThen(pageOf("/writes/done-one")),
          Effect.map((page) => page.settles),
        )

      expect(yield* settles({})).toBe(true)
      expect(yield* settles({ status: "running" })).toBe(false)
      expect(yield* settles({ status: "running", blockedOnThreadWait: true })).toBe(false)
      expect(yield* settles({ latestRunId: null }, { runs: [] })).toBe(false)
      // A run the list leaves out, such as T3 tidying up the thread, still keeps T3 from settling it.
      expect(yield* settles({}, { runs: [ENDED, { status: "running" }] })).toBe(false)
    }),
  )

  test(
    "a question comes with its options, and a finished thread with the replies",
    Effect.gen(function* () {
      const asked = yield* pageOf("/writes/asks-one")
      const done = yield* pageOf("/writes/done-one")

      expect(asked.ask?.questions).toEqual([
        {
          text: "Should I merge it?",
          many: false,
          least: 1,
          optional: false,
          options: [
            { label: "Merge it", note: "CI is green.", best: true },
            { label: "Wait", note: "", best: false },
          ],
        },
      ])
      expect(asked).toMatchObject({ text: "", replies: [], settles: false })
      expect(done).toMatchObject({
        text: "The fix is up.",
        ask: null,
        replies: ["continue"],
        settles: true,
        run: "run-1",
      })
    }),
  )

  test(
    "what the watch cannot answer says where to answer",
    Effect.gen(function* () {
      const text = "Should I merge it?\n\nAnswer in T3 Code."
      expect(yield* pageOf("/reads/asks-one")).toMatchObject({ text, ask: null, replies: [], settles: false })

      const long = { ...one, question: "Why? ".repeat(400) }
      yield* change({ conversations: { "asks-one": asking([long]) } })
      expect((yield* pageOf("/writes/asks-one")).text).toMatch(/\(more in T3 Code\)[^]*Why\?\n\nAnswer in T3 Code\.$/)

      yield* change({ conversations: { "asks-one": asking([{ ...one, options: [] }]) } })
      expect(yield* pageOf("/writes/asks-one")).toMatchObject({ text, ask: null, replies: [] })

      yield* change({ conversations: { "asks-one": conversation("Before") } })
      expect(yield* pageOf("/writes/asks-one")).toMatchObject({ text: "Asks a question. Answer in T3 Code." })
    }),
  )

  test(
    "a thread that waits for the user to sign in somewhere shows why, and takes no reply",
    Effect.gen(function* () {
      const waits = { pendingBackgroundTasks: [{ kind: "command", awaited: true, needsUserAction: true }] }
      yield* change({ threads: [wireShell("done-one", waits)] })

      expect((yield* deckOf).cards[0]).toMatchObject({ state: "asks", text: "The fix is up.", asks: null })
      const text = "The fix is up.\n\nWaits for you to do this."
      expect(yield* pageOf("/writes/done-one")).toMatchObject({ text, ask: null, replies: [], settles: false })
    }),
  )
})

const queued = conversation("Stopped.", { runs: [ENDED, { status: "queued", queueHeld: true }] })

describe("answering", () => {
  const answer = (picks: ReadonlyArray<ReadonlyArray<number>>, thread = "/writes/asks-one") =>
    Effect.gen(function* () {
      const id = (yield* pageOf("/writes/asks-one")).ask?.id
      return yield* call("POST", `${thread}/answer`, { request: "press0001", ask: id, picks })
    })

  test(
    "all questions go to T3 together, in the words it expects",
    Effect.gen(function* () {
      yield* change({ conversations: { "asks-one": asking([one, several]) } })

      expect(yield* answer([[1], [0, 1]])).toEqual({ status: 200, body: { ok: true } })
      expect(yield* commands).toEqual([
        {
          type: "runtime-request.respond",
          commandId: "t3-garmin:press0001",
          threadId: "asks-one",
          requestId: REQUEST_ID,
          answers: { merge: "wait-for-me", also: ["Merge it (Recommended)", "wait-for-me"] },
        },
      ])
    }),
  )

  test(
    "a question that a long run pushed out of sight can still be answered",
    Effect.gen(function* () {
      yield* change({ conversations: { "asks-one": asking([one], false) } })

      expect((yield* deckOf).cards[0]?.text).toBe("Should I merge it?")
      expect((yield* answer([[0]])).status).toBe(200)
    }),
  )

  test(
    "a subagent's question shows on the user's thread, and its answer goes to the subagent",
    Effect.gen(function* () {
      const lineage = { relationshipToParent: "subagent", rootThreadId: "read-one", parentThreadId: "read-one" }
      yield* change({
        threads: [wireShell("read-one", { status: "running" }), wireShell(HELPER, { ...asks, lineage })],
        conversations: { "read-one": conversation("Old news."), [HELPER]: asking([one]) },
      })
      const [card] = (yield* deckOf).cards
      const { ask } = yield* pageOf("/writes/read-one")
      expect(card).toMatchObject({ thread: "read-one", state: "asks", text: "Should I merge it?", asks: ask?.id })

      const path = `/writes/${encodeURIComponent(ask?.thread ?? "")}/answer`
      yield* call("POST", path, { request: "press0001", ask: ask?.id, picks: [[0]] })
      expect(yield* commands).toMatchObject([{ type: "runtime-request.respond", threadId: HELPER }])
    }),
  )

  test(
    "a retry after T3 forgot the question sends the same command, so T3 can tell it was done",
    Effect.gen(function* () {
      const ask = (yield* pageOf("/writes/asks-one")).ask?.id
      const press = call("POST", "/writes/asks-one/answer", { request: "press0001", ask, picks: [[0]] })
      yield* press
      yield* change({ threads: [wireShell("asks-one")], conversations: { "asks-one": conversation("Thanks.") } })

      expect((yield* press).status).toBe(200)
      const [first, second] = yield* commands
      expect(second).toEqual(first)
    }),
  )

  test(
    "picks that do not answer the question never reach T3",
    Effect.gen(function* () {
      for (const picks of [[], [[]], [[2]], [[0, 1]], [[0], [0]]]) {
        expect((yield* answer(picks)).status).toBe(409)
      }
      expect(yield* commands).toEqual([])
    }),
  )

  test(
    "a question the watch could not show whole is not answered from it",
    Effect.gen(function* () {
      const command = { ...one, question: "Run this?\n\n```sh\nrm -rf build\n```" }
      yield* change({ conversations: { "asks-one": asking([command]) } })
      const body = { request: "press0001", ask: shortId(REQUEST_ID), picks: [[0]] }

      expect((yield* call("POST", "/writes/asks-one/answer", body)).status).toBe(409)
      expect(yield* commands).toEqual([])
    }),
  )

  test(
    "T3's refusal reaches the watch as a refusal, and a missing right as something no retry can help",
    Effect.gen(function* () {
      const message = "Runtime request is resolved."
      yield* change({ refusal: { _tag: "OrchestrationV2DispatchCommandError", message } })
      expect(yield* answer([[0]])).toMatchObject({ status: 409, body: { message } })

      yield* change({ refusal: { _tag: "EnvironmentAuthorizationError", message: "orchestration:operate" } })
      expect((yield* answer([[0]])).status).toBe(403)
    }),
  )
})

describe("other commands", () => {
  test(
    "a reply waits for the run to end, and only the phrases in the settings can be sent",
    Effect.gen(function* () {
      const reply = (text: string) =>
        call("POST", "/writes/done-one/reply", { request: "press0002", run: "run-1", text })

      expect((yield* reply("rm -rf /")).status).toBe(409)
      expect((yield* reply("continue")).status).toBe(200)
      expect(yield* commands).toEqual([
        {
          type: "message.dispatch",
          commandId: "t3-garmin:press0002",
          threadId: "done-one",
          messageId: "t3-garmin:press0002",
          text: "continue",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "mobile",
        },
      ])
    }),
  )

  test(
    "a reply to a thread that has gone on is refused, but not the retry of one that arrived",
    Effect.gen(function* () {
      const reply = (request: string) =>
        call("POST", "/writes/done-one/reply", { request, run: "run-1", text: "continue" }).pipe(
          Effect.map(({ status }) => status),
        )
      const goOn = change({ conversations: { "done-one": conversation("The fix is up.", { runs: [ENDED, ENDED] }) } })
      yield* change({ refusal: { _tag: "OrchestrationV2DispatchCommandError", message: "Busy" } })
      expect(yield* reply("lost00001")).toBe(409)
      yield* change({ refusal: null })
      expect(yield* reply("arrived01")).toBe(200)

      yield* goOn
      expect(yield* reply("lost00001")).toBe(409)
      expect(yield* reply("arrived01")).toBe(200)
      expect((yield* commands).map(({ commandId }) => commandId)).toEqual([
        "t3-garmin:arrived01",
        "t3-garmin:arrived01",
      ])
    }),
  )

  test(
    "a reply that would come after a queued message is refused, but not the retry of one that arrived",
    Effect.gen(function* () {
      const reply = (request: string, run: string) =>
        call("POST", "/writes/done-one/reply", { request, run, text: "continue" }).pipe(
          Effect.map(({ status }) => status),
        )
      expect(yield* reply("arrived01", "run-1")).toBe(200)
      yield* change({ conversations: { "done-one": queued } })

      const text = "Stopped.\n\nAnother message waits in the queue. Go on in T3 Code."
      expect(yield* pageOf("/writes/done-one")).toMatchObject({ text, replies: [], settles: false })
      expect(yield* reply("another01", "run-2")).toBe(409)
      expect(yield* reply("arrived01", "run-1")).toBe(200)
    }),
  )

  test(
    "opening marks as read what was there to read, and settling names the run it is about",
    Effect.gen(function* () {
      // To the millisecond, or a thread that ended in the same second stays unread.
      const ended = NOW.replace(".000Z", ".250Z")
      yield* change({ threads: [wireShell("done-one", { latestRunCompletedAt: ended, lastVisitedAt: ago(5) })] })
      const { at } = yield* call("GET", "/writes/done-one").pipe(
        Effect.flatMap(({ body }) => Schema.decodeUnknownEffect(Schema.Struct({ at: Schema.String }))(body)),
      )
      yield* call("POST", "/writes/done-one/open", { request: "press0003", at })
      yield* call("POST", "/writes/done-one/settle", { request: "press0004", run: "run-1" })

      const target = { threadId: "done-one" }
      expect(yield* commands).toEqual([
        { type: "thread.visit", commandId: "t3-garmin:press0003", ...target, visitedAt: ended, opened: true },
        { type: "thread.settle", commandId: "t3-garmin:press0004", ...target, expectedLatestRunId: "run-1" },
      ])
    }),
  )
})

describe("who gets in", () => {
  test(
    "nothing is answered without the watch's key",
    Effect.gen(function* () {
      expect((yield* call("GET", "", undefined, "0".repeat(64))).status).toBe(401)
      const settle = call("POST", "/writes/done-one/settle", { request: "press0005", run: "run-1" }, "")
      expect((yield* settle).status).toBe(401)
      expect(yield* commands).toEqual([])
    }),
  )

  test(
    "a machine that only allows reading gets no commands",
    Effect.gen(function* () {
      const settle = (thread: string) => call("POST", `/${thread}/settle`, { request: "press0006", run: "run-1" })

      expect((yield* settle("reads/done-one")).status).toBe(403)
      expect((yield* settle("elsewhere/done-one")).status).toBe(404)
      expect((yield* settle("studio/done-one")).status).toBe(503)
      expect(yield* commands).toEqual([])
    }),
  )

  test(
    "a thread id cannot name another path at T3",
    Effect.gen(function* () {
      const path = `/writes/${encodeURIComponent("../../auth")}`
      expect((yield* call("GET", path)).status).toBe(400)
      expect(() => ThreadId.make("a/b")).toThrow()
    }),
  )
})
