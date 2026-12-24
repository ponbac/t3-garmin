import { Context, Effect, Layer, Ref, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { Rpc, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc"

type Json = Readonly<Record<string, Schema.Json>>

/** T3's two ways to say no to a command. */
interface Refusal {
  readonly _tag: "OrchestrationV2DispatchCommandError" | "EnvironmentAuthorizationError"
  readonly message: string
}

/**
 * What the fake server holds. A test sets it, and reads the commands that arrived. `sequence` is the number of the last
 * change the list knows of, and `next` what changes right after the list was read.
 */
export interface State {
  readonly sequence: number
  readonly next: Partial<State>
  readonly token: string
  readonly threads: ReadonlyArray<object>
  readonly conversations: Readonly<Record<string, ReturnType<typeof conversation>>>
  readonly commands: ReadonlyArray<Json>
  readonly refusal: Refusal | null
}

export class FakeT3 extends Context.Service<FakeT3, Ref.Ref<State>>()("@t3-garmin/test/FakeT3") {}

export const TOKEN = "token-for-the-bridge"

interface Run {
  readonly status: string
  readonly queueHeld?: boolean
}
export const ENDED: Run = { status: "completed" }

/**
 * A thread as T3 sends it: what was said in the first of its `runs`, or in `from`, and the questions it asked. `sequence` is the
 * number of its last change.
 */
export const conversation = (
  text: string,
  {
    runs = [ENDED],
    from = "run-1",
    sequence = 1,
    asked = [],
    isVisible = true,
  }: {
    readonly runs?: ReadonlyArray<Run>
    readonly from?: string | null
    readonly sequence?: number
    readonly asked?: ReadonlyArray<object>
    readonly isVisible?: boolean
  } = {},
) => {
  const visible = [{ type: "command_execution" }, ...(isVisible ? asked : [])]

  return {
    sequence,
    runs: runs.map((run, index) => ({ ...run, id: `run-${index + 1}`, ordinal: index + 1 })),
    messages: [
      { id: "a", role: "assistant", text: "Earlier", runId: "run-1" },
      { id: "b", role: "assistant", text, runId: from },
      { id: "c", role: "user", text: "Thanks", runId: `run-${runs.length}` },
    ],
    visibleTurnItems: visible.map((item) => ({ item })),
    turnItems: [{ type: "command_execution" }, ...asked],
  }
}

const Dispatch = RpcGroup.make(
  Rpc.make("orchestration.dispatchCommand", {
    payload: Schema.Record(Schema.String, Schema.Json),
    success: Schema.Struct({ sequence: Schema.Finite }),
    error: Schema.Union([
      Schema.TaggedStruct("OrchestrationV2DispatchCommandError", { message: Schema.String }),
      Schema.TaggedStruct("EnvironmentAuthorizationError", { message: Schema.String }),
    ]),
  }),
)

const answer = Effect.fnUntraced(function* (find: (state: State) => object | undefined) {
  const { headers } = yield* HttpServerRequest.HttpServerRequest
  const state = yield* Ref.get(yield* FakeT3)
  if (headers["authorization"] !== `Bearer ${state.token}`) return HttpServerResponse.empty({ status: 401 })
  const body = find(state)

  return body ? HttpServerResponse.jsonUnsafe(body) : HttpServerResponse.empty({ status: 404 })
})

/**
 * T3 Code's HTTP routes and command socket over a real connection, since the bridge's risk is in how it speaks to them.
 * What T3 does with a command stays T3's business: this one only records those it accepts, and shows the messages.
 */
export const layer = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/api/orchestration/shell",
    answer(({ sequence, threads }) => ({
      snapshotSequence: sequence,
      threads,
      projects: [{ id: "project", title: "harbor" }],
    })).pipe(
      Effect.tap(() => FakeT3.pipe(Effect.flatMap(Ref.update((state) => ({ ...state, next: {}, ...state.next }))))),
    ),
  ),
  HttpRouter.add(
    "GET",
    "/api/orchestration/threads/:id/bounded",
    HttpRouter.params.pipe(
      Effect.flatMap(({ id = "" }) =>
        answer(({ conversations, commands }) => {
          const held = conversations[id]
          if (!held) return undefined
          const { sequence, ...projection } = held
          const sent = commands.filter(
            (command) => command["type"] === "message.dispatch" && command["threadId"] === id,
          )
          const messages = sent.map(({ messageId, text }) => ({ id: messageId, role: "user", text, runId: null }))
          return {
            snapshotSequence: sequence,
            projection: { ...projection, messages: [...projection.messages, ...messages] },
          }
        }),
      ),
    ),
  ),
  RpcServer.layer(Dispatch).pipe(
    Layer.provide(
      Dispatch.toLayer(
        FakeT3.pipe(
          Effect.map((state) => ({
            "orchestration.dispatchCommand": (command: Json) =>
              Ref.updateAndGet(state, (held) =>
                held.refusal ? held : { ...held, commands: [...held.commands, command] },
              ).pipe(
                Effect.flatMap(({ refusal, commands }) =>
                  refusal ? Effect.fail(refusal) : Effect.succeed({ sequence: commands.length }),
                ),
              ),
          })),
        ),
      ),
    ),
    Layer.provide(RpcServer.layerProtocolWebsocket({ path: "/ws" })),
    Layer.provide(RpcSerialization.layerJson),
  ),
)
