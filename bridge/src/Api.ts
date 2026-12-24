import { Effect, Layer, Redacted, Schema } from "effect"
import { HttpRouter } from "effect/http"
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSecurity,
} from "effect/http-api"
import { createHash, timingSafeEqual } from "node:crypto"
import { RequestId } from "./Command.ts"
import { MachineName } from "./Machine.ts"
import { Picks } from "./Question.ts"
import { BridgeSettings } from "./Settings.ts"
import { CommandRefused, MachineUnreachable, NotAllowed, ThreadNotFound } from "./T3.ts"
import { ThreadId } from "./Thread.ts"
import { Deck, Page, Watch } from "./Watch.ts"

/** The request did not carry the watch's key. */
export class Unauthorized extends Schema.TaggedError<Unauthorized, { readonly brand: unique symbol }>()(
  "@t3-garmin/Unauthorized",
  { message: Schema.String },
  { httpApiStatus: 401 },
) {}

/** Lets a request through only with the watch's key as its bearer token. */
export class WatchKey extends HttpApiMiddleware.Service<WatchKey>()("@t3-garmin/WatchKey", {
  error: Unauthorized,
  security: { bearer: HttpApiSecurity.bearer },
}) {}

const params = { machine: MachineName, thread: ThreadId }
// Garmin's client reads an empty answer as an error, so a command that worked says so.
const success = Schema.Struct({ ok: Schema.Literal(true) })
const error = [ThreadNotFound, MachineUnreachable, NotAllowed, CommandRefused] as const
const done = { ok: true } as const

/** The whole surface of the bridge. Nothing here passes a request on to T3's own API. */
export const Api = HttpApi.make("Bridge")
  .add(
    HttpApiGroup.make("watch")
      .add(
        HttpApiEndpoint.get("deck", "/v1/threads", { success: Deck }),
        HttpApiEndpoint.get("page", "/v1/threads/:machine/:thread", {
          params,
          success: Page,
          error: [ThreadNotFound, MachineUnreachable, NotAllowed],
        }),
        HttpApiEndpoint.post("answer", "/v1/threads/:machine/:thread/answer", {
          params,
          payload: Schema.Struct({ request: RequestId, ask: Schema.String, picks: Picks }),
          success,
          error,
        }),
        HttpApiEndpoint.post("reply", "/v1/threads/:machine/:thread/reply", {
          params,
          payload: Schema.Struct({ request: RequestId, run: Page.fields.run, text: Schema.String }),
          success,
          error,
        }),
        HttpApiEndpoint.post("settle", "/v1/threads/:machine/:thread/settle", {
          params,
          payload: Schema.Struct({ request: RequestId, run: Schema.String }),
          success,
          error,
        }),
        HttpApiEndpoint.post("open", "/v1/threads/:machine/:thread/open", {
          params,
          payload: Schema.Struct({ request: RequestId, at: Page.fields.at }),
          success,
          error,
        }),
      )
      .middleware(WatchKey),
  )
  .middleware(HttpApiMiddleware.ProblemDetails)

const digest = (key: string) => createHash("sha256").update(key).digest()

const WatchKeyLive = Layer.effect(
  WatchKey,
  Effect.gen(function* () {
    const expected = digest(Redacted.value((yield* BridgeSettings).watchKey))

    return WatchKey.of({
      bearer: (response, { credential }) =>
        timingSafeEqual(digest(Redacted.value(credential)), expected)
          ? response
          : Effect.fail(new Unauthorized({ message: "Wrong key" })),
    })
  }),
)

const Handlers = HttpApiBuilder.group(Api, "watch", (handlers) =>
  Effect.gen(function* () {
    const watch = yield* Watch

    return handlers
      .handle("deck", () => watch.deck())
      .handle("page", ({ params }) => watch.page(params.machine, params.thread))
      .handle("answer", ({ params, payload: { request, ask, picks } }) =>
        watch.answer({ ...params, request }, ask, picks).pipe(Effect.as(done)),
      )
      .handle("reply", ({ params, payload: { request, run, text } }) =>
        watch.reply({ ...params, request }, run, text).pipe(Effect.as(done)),
      )
      .handle("settle", ({ params, payload: { request, run } }) =>
        watch.settle({ ...params, request }, run).pipe(Effect.as(done)),
      )
      .handle("open", ({ params, payload: { request, at } }) =>
        watch.open({ ...params, request }, at).pipe(Effect.as(done)),
      )
  }),
)

const routes = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(Handlers),
  Layer.provide(WatchKeyLive),
  Layer.provide(HttpApiMiddleware.layerProblemDetails()),
)

/** The bridge, serving its routes. Needs a `Watch` and the settings that hold the watch's key. */
export const served = HttpRouter.serve(routes, {
  // The router stops at 100 characters. A subagent's thread id is longer, and each percent sign in it takes three.
  routerConfig: { maxParamLength: 1500 },
})
