import { BunHttpServer, BunRuntime, BunServices, BunSocket } from "@effect/platform-bun"
import { Config, Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { served } from "./Api.ts"
import { BridgeSettings, layerFile } from "./Settings.ts"
import { layer as t3 } from "./T3.ts"
import { layer as watch } from "./Watch.ts"

const settings = Layer.unwrap(Config.String("T3_GARMIN_SETTINGS").pipe(Effect.map(layerFile)))

// Only this machine can connect. `tailscale serve` adds HTTPS and lets the tailnet in.
const server = Layer.unwrap(
  BridgeSettings.pipe(Effect.map(({ port }) => BunHttpServer.layer({ hostname: "127.0.0.1", port }))),
)

const main = served.pipe(
  Layer.provide(server),
  Layer.provide(watch),
  Layer.provide(t3),
  Layer.provide(settings),
  Layer.provide([BunServices.layer, FetchHttpClient.layer, BunSocket.layerWebSocketConstructor]),
)

BunRuntime.runMain(Layer.launch(main))
