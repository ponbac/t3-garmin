import { BunHttpServer, BunRuntime } from "@effect/platform-bun"
import { Config, DateTime, Effect, Layer, Redacted, Ref } from "effect"
import { served } from "../src/Api.ts"
import { type Machine, MachineName } from "../src/Machine.ts"
import { BridgeSettings } from "../src/Settings.ts"
import { CommandRefused, MachineUnreachable, T3, ThreadNotFound } from "../src/T3.ts"
import { type Shell, type State, ThreadId } from "../src/Thread.ts"
import { layer as watch } from "../src/Watch.ts"
import { type Scene, sceneNames, scenes, type Thread } from "./scenes.ts"

const RUN_TIME = "8 seconds"
const OLD: Thread = { minutes: 60 * 48, state: "done", project: "atlas", title: "Long done", text: "Done." }
const ENDED: ReadonlySet<State> = new Set(["failed", "woke", "done"])

/** A thread of the demo as it stands now. `run` counts what was started in it. */
interface Held extends Omit<Thread, "minutes"> {
  readonly id: ThreadId
  readonly since: DateTime.Utc
  readonly run: number
}

const runOf = ({ id, run }: Held) => `${id}:run:${run}`

const shellOf = (thread: Held, request: string): Shell => {
  const { id, state, since, title, project } = thread
  const isRunning = state === "working" || state === "waiting"

  return {
    id,
    title,
    projectId: project,
    status: isRunning ? "running" : state === "failed" ? "failed" : "completed",
    lineage: { relationshipToParent: null, rootThreadId: id, parentThreadId: null },
    latestRunId: runOf(thread),
    latestRunCompletedAt: isRunning ? null : since,
    activityRunStartedAt: since,
    blockedOnThreadWait: state === "waiting",
    pendingRuntimeRequest: thread.questions ? { id: request, kind: "user_input", createdAt: since } : null,
    settledOverride: null,
    lastVisitedAt: state === "read" ? since : DateTime.subtract(since, { minutes: 1 }),
    updatedAt: since,
  }
}

/** Stands in for T3 with invented threads, so the watch app can be tried in the simulator without touching real ones. */
const demo = ({ threads, old, refuses }: Scene) =>
  Layer.effect(
    T3,
    Effect.gen(function* () {
      const start = yield* DateTime.now
      const scope = yield* Effect.scope
      const asked = yield* Ref.make(0)
      const held = yield* Ref.make<ReadonlyArray<Held>>(
        [...threads, ...Array.from({ length: old }, () => OLD)].map(({ minutes, ...thread }, index) => ({
          ...thread,
          id: ThreadId.make(`demo:${index}`),
          since: DateTime.subtract(start, { minutes }),
          run: 1,
        })),
      )
      const change = (id: string, to: (thread: Held) => Partial<Held>) =>
        Ref.update(held, (all) =>
          all.map((thread) => (thread.id === id ? Object.assign({}, thread, to(thread)) : thread)),
        )
      const requestOf = (thread: Held, count: number) => `ask:${thread.id}:${thread.asksAnew ? count : ""}`

      // Whatever the watch sends starts a run, which ends a little later.
      const run = Effect.fnUntraced(function* (id: string, sent: string) {
        yield* Effect.logInfo(`${id} got: ${sent}`)
        const since = yield* DateTime.now
        yield* change(id, (thread) => ({
          state: "working",
          since,
          text: "On it.",
          run: thread.run + 1,
          questions: undefined,
          isQueued: false,
        }))
        yield* Effect.sleep(RUN_TIME).pipe(
          Effect.andThen(DateTime.now),
          Effect.flatMap((ended) =>
            change(id, () => ({ state: "done", since: ended, text: `Finished. You said: ${sent}` })),
          ),
          Effect.forkIn(scope),
        )
      })

      return T3.of({
        overview: Effect.fn("Demo.overview")(function* ({ name }) {
          if (name !== DEMO) return yield* new MachineUnreachable({ message: `${name} is off` })
          const count = yield* Ref.updateAndGet(asked, (before) => before + 1)
          const all = yield* Ref.get(held)
          return {
            sequence: 0,
            shells: all.map((thread) => shellOf(thread, requestOf(thread, count))),
            projects: new Map(all.map(({ project }) => [project, project])),
          }
        }),

        conversation: Effect.fn("Demo.conversation")(function* (_, id) {
          const thread = (yield* Ref.get(held)).find((known) => known.id === id)
          if (!thread) return yield* new ThreadNotFound({ message: "No such thread" })
          const latest = runOf(thread)
          return {
            sequence: 0,
            run: latest,
            current: thread.state === "working" ? latest : null,
            isBusy: thread.state === "working" || thread.isQueued === true,
            isQueued: thread.isQueued === true,
            messages: [{ id: `${latest}:last`, role: "assistant", text: thread.text, runId: latest }],
            requests: thread.questions
              ? [{ id: requestOf(thread, yield* Ref.get(asked)), questions: thread.questions }]
              : [],
          }
        }),

        send: Effect.fn("Demo.send")(function* (_, command) {
          if (refuses) return yield* new CommandRefused({ message: "This scene refuses everything" })
          const { threadId: id } = command
          switch (command.type) {
            case "thread.settle":
              return yield* Ref.update(held, (all) => all.filter((thread) => thread.id !== id))
            case "thread.visit":
              return yield* change(id, ({ state }) => (ENDED.has(state) ? { state: "read" } : {}))
            case "message.dispatch":
              return yield* run(id, command.text)
            case "runtime-request.respond":
              return yield* run(id, Object.values(command.answers).flat().join(", "))
          }
        }),
      })
    }),
  )

const DEMO = MachineName.make("demo")
/** The key of the demo, and of nothing else. */
const DEMO_KEY = "0".repeat(64)

const machine = (name: string): Machine => ({
  name: MachineName.make(name),
  url: "http://127.0.0.1",
  token: Redacted.make("unused"),
  writes: true,
})

const settings = (port: number, { away }: Scene) =>
  Layer.succeed(BridgeSettings, {
    watchKey: Redacted.make(DEMO_KEY),
    port,
    machines: [machine(DEMO), ...away.map(machine)],
    replies: ["continue", "approved", "status?", "merge it", "rebase on latest main"],
  })

const main = Layer.unwrap(
  Effect.gen(function* () {
    const name = yield* Config.Literals(sceneNames, "SCENE").pipe(Config.withDefault("busy"))
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(18500))

    return served.pipe(
      Layer.provide(BunHttpServer.layer({ hostname: "127.0.0.1", port })),
      Layer.provide(watch),
      Layer.provide(demo(scenes[name])),
      Layer.provide(settings(port, scenes[name])),
    )
  }),
)

BunRuntime.runMain(Layer.launch(main))
