import { Context, Effect, Layer, Redacted, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { Rpc, RpcClient, RpcGroup, RpcSerialization } from "effect/rpc"
import { Socket } from "effect/socket"
import { Command } from "./Command.ts"
import type { Machine } from "./Machine.ts"
import { Asked, type Request } from "./Question.ts"
import { RUNNING, Shell, type ThreadId } from "./Thread.ts"

/** A machine that is off never answers, so this is also how long the watch waits on it. */
const PATIENCE = "2500 millis"
const COMMAND_PATIENCE = "10 seconds"

/** A machine that did not give a usable answer. The message is safe to log and never holds what T3 sent. */
export class MachineUnreachable extends Schema.TaggedError<MachineUnreachable, { readonly brand: unique symbol }>()(
  "@t3-garmin/MachineUnreachable",
  { message: Schema.String },
  { httpApiStatus: 503 },
) {}

/** The machine answers, but neither the settings nor its token allow this. Trying again does not help. */
export class NotAllowed extends Schema.TaggedError<NotAllowed, { readonly brand: unique symbol }>()(
  "@t3-garmin/NotAllowed",
  { message: Schema.String },
  { httpApiStatus: 403 },
) {}

/** The machine answered, but has no such thread. */
export class ThreadNotFound extends Schema.TaggedError<ThreadNotFound, { readonly brand: unique symbol }>()(
  "@t3-garmin/ThreadNotFound",
  { message: Schema.String },
  { httpApiStatus: 404 },
) {}

const Snapshot = Schema.Struct({
  snapshotSequence: Schema.Finite,
  threads: Schema.Array(Shell),
  projects: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
})

/** A machine's open threads, with the names of their projects. `sequence` is T3's count of changes at that time. */
export interface Overview {
  readonly sequence: number
  readonly shells: ReadonlyArray<Shell>
  readonly projects: ReadonlyMap<string, string>
}

const TurnItem = Schema.Struct({
  requestId: Schema.optional(Schema.NullOr(Schema.String)),
  questions: Schema.optional(Schema.Array(Asked)),
})

const Projection = Schema.Struct({
  snapshotSequence: Schema.Finite,
  projection: Schema.Struct({
    runs: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        ordinal: Schema.Finite,
        status: Schema.String,
      }),
    ),
    messages: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        role: Schema.String,
        text: Schema.String,
        runId: Schema.NullOr(Schema.String),
      }),
    ),
    visibleTurnItems: Schema.Array(Schema.Struct({ item: TurnItem })),
    // A long run pushes its open question out of the visible items. T3 keeps it here.
    turnItems: Schema.Array(TurnItem),
  }),
})

/**
 * The end of a thread, as it was after its last change, which had the number `sequence`.
 *
 * - `run`: the newest run of any kind, which T3 compares when a thread is settled. The shell leaves out some.
 * - `current`: the run that goes on now. Newer ones may wait in the queue behind it.
 * - `isBusy`: whether any run goes on or waits for its turn
 * - `isQueued`: whether a message waits in the queue. T3 puts the user's next one behind it, and sets it off if it was held.
 * - `requests`: what the thread asked, answered or not. T3 forgets an answered one after a while.
 */
export interface Conversation {
  readonly sequence: number
  readonly run: string | null
  readonly current: string | null
  readonly isBusy: boolean
  readonly isQueued: boolean
  readonly messages: (typeof Projection.Type)["projection"]["messages"]
  readonly requests: ReadonlyArray<Request>
}

/** T3 answered and would not carry out the command, for example because the question was already answered. */
export class CommandRefused extends Schema.TaggedError<CommandRefused, { readonly brand: unique symbol }>()(
  "@t3-garmin/CommandRefused",
  { message: Schema.String },
  { httpApiStatus: 409 },
) {}

export interface Interface {
  readonly overview: (machine: Machine) => Effect.Effect<Overview, MachineUnreachable | NotAllowed>
  readonly conversation: (
    machine: Machine,
    thread: ThreadId,
  ) => Effect.Effect<Conversation, MachineUnreachable | NotAllowed | ThreadNotFound>
  /** Safe to repeat: T3 carries out a command id once. After `MachineUnreachable` it may or may not have done so. */
  readonly send: (
    machine: Machine,
    command: Command,
  ) => Effect.Effect<void, MachineUnreachable | NotAllowed | CommandRefused>
}

const Refusal = Schema.Union([
  Schema.TaggedStruct("OrchestrationV2DispatchCommandError", { message: Schema.String }),
  Schema.TaggedStruct("EnvironmentAuthorizationError", { message: Schema.String }),
])

const Dispatch = RpcGroup.make(
  Rpc.make("orchestration.dispatchCommand", {
    payload: Command,
    success: Schema.Struct({ sequence: Schema.Finite }),
    error: Refusal,
  }),
)

/** T3 Code's own API: threads over HTTP, and commands over the WebSocket its apps use. */
export class T3 extends Context.Service<T3, Interface>()("@t3-garmin/T3") {}

/** The API follows T3 Code's version, so a T3 update that changes it shows as unreachable. */
export const layer = Layer.effect(
  T3,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient
    const webSocket = yield* Socket.WebSocketConstructor

    const unreachable = (machine: Machine, reason: string) =>
      new MachineUnreachable({ message: `${machine.name} did not answer: ${reason}` })
    const notAllowed = (machine: Machine) =>
      new NotAllowed({ message: `The token for ${machine.name} does not allow this` })

    const get = Effect.fnUntraced(
      function* <S extends Schema.Constraint>(machine: Machine, path: string, schema: S) {
        const response = yield* HttpClientRequest.get(`${machine.url}/api/orchestration/${path}`).pipe(
          HttpClientRequest.bearerToken(machine.token),
          HttpClientRequest.setHeader("x-t3-orchestration-protocol", "2"),
          http.execute,
          Effect.flatMap(HttpClientResponse.filterStatusOk),
        )
        return yield* HttpClientResponse.schemaBodyJson(schema)(response)
      },
      (effect, machine) =>
        effect.pipe(
          Effect.timeout(PATIENCE),
          Effect.catchTags({
            TimeoutError: () => Effect.fail({ reason: "no answer", status: 0 }),
            SchemaError: () => Effect.fail({ reason: "its answer has changed shape", status: 0 }),
            HttpClientError: (error) => {
              const status = error.response?.status ?? 0
              return Effect.fail({ reason: status ? `status ${status}` : "no connection", status })
            },
          }),
          Effect.mapError(({ reason, status }) => ({
            status,
            error: status === 401 || status === 403 ? notAllowed(machine) : unreachable(machine, reason),
          })),
        ),
    )

    return T3.of({
      overview: Effect.fn("T3.overview")(function* (machine) {
        const snapshot = yield* get(machine, "shell?omitIdleSubagents=1&omitOlderSettled=1", Snapshot).pipe(
          Effect.mapError(({ error }) => error),
        )
        return {
          sequence: snapshot.snapshotSequence,
          shells: snapshot.threads,
          projects: new Map(snapshot.projects.map(({ id, title }) => [id, title])),
        }
      }),

      conversation: Effect.fn("T3.conversation")(function* (machine, thread) {
        const { snapshotSequence: sequence, projection } = yield* get(
          machine,
          `threads/${encodeURIComponent(thread)}/bounded?deferWork=1&deferTurns=1`,
          Projection,
        ).pipe(
          Effect.mapError(({ error, status }) =>
            status === 404 ? new ThreadNotFound({ message: "No such thread" }) : error,
          ),
        )

        const runs = projection.runs.toSorted((a, b) => b.ordinal - a.ordinal)
        const live = runs.filter(({ status }) => RUNNING.has(status))

        return {
          sequence,
          run: runs[0]?.id ?? null,
          current: live.find(({ status }) => status !== "queued")?.id ?? null,
          isBusy: live.length > 0,
          isQueued: live.some(({ status }) => status === "queued"),
          messages: projection.messages,
          requests: [...projection.visibleTurnItems.map(({ item }) => item), ...projection.turnItems].flatMap(
            ({ requestId: id, questions }) => (id && questions ? [{ id, questions }] : []),
          ),
        }
      }),

      send: Effect.fn("T3.send")(function* (machine, command) {
        const url = `${machine.url.replace(/^http/, "ws")}/ws?orchestrationProtocol=2`
        const protocol = RpcClient.layerProtocolSocket().pipe(
          Layer.provide(
            Socket.layerWebSocket(url, { headers: { authorization: `Bearer ${Redacted.value(machine.token)}` } }),
          ),
          Layer.provide([RpcSerialization.layerJson, Layer.succeed(Socket.WebSocketConstructor, webSocket)]),
        )

        yield* RpcClient.make(Dispatch).pipe(
          Effect.flatMap((client) => client["orchestration.dispatchCommand"](command)),
          Effect.scoped,
          Effect.provide(protocol),
          Effect.timeout(COMMAND_PATIENCE),
          Effect.catchTags({
            TimeoutError: () => Effect.fail(unreachable(machine, "no answer to a command")),
            RpcClientError: () => Effect.fail(unreachable(machine, "no connection for a command")),
            EnvironmentAuthorizationError: () => Effect.fail(notAllowed(machine)),
            OrchestrationV2DispatchCommandError: ({ message }) => Effect.fail(new CommandRefused({ message })),
          }),
        )
      }),
    })
  }),
)
