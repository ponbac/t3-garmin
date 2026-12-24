import { Context, Effect, FileSystem, Layer, Schema } from "effect"
import { Machine } from "./Machine.ts"

/** 32 random bytes in hex, made with `openssl rand -hex 32`. */
const Key = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))

const SettingsFile = Schema.Struct({
  /** What the watch must send as its bearer token. */
  watchKey: Schema.RedactedFromValue(Key),
  port: Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65535 })),
  machines: Schema.NonEmptyArray(Machine).check(
    Schema.makeFilter((machines) => new Set(machines.map(({ name }) => name)).size === machines.length, {
      message: "Machine names must differ",
    }),
  ),
  /** The phrases the watch may send. It can send nothing else, apart from an option a question offers. */
  replies: Schema.Array(Schema.NonEmptyString.check(Schema.isMaxLength(120))).check(Schema.isMaxLength(12)),
})
export interface Settings extends Schema.Schema.Type<typeof SettingsFile> {}

/** The bridge's settings, parsed once at the start. */
export class BridgeSettings extends Context.Service<BridgeSettings, Settings>()("@t3-garmin/Settings") {}

/** The settings file cannot be used. The message names the problem without the file's contents. */
export class SettingsUnusable extends Schema.TaggedError<SettingsUnusable, { readonly brand: unique symbol }>()(
  "@t3-garmin/SettingsUnusable",
  {
    message: Schema.String,
  },
) {}

/** Reads the settings from a JSON file that only its owner can open, since it holds every key. */
export const layerFile = (path: string) =>
  Layer.effect(
    BridgeSettings,
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const unusable = (message: string) => () => new SettingsUnusable({ message: `${path}: ${message}` })

      const { mode } = yield* files.stat(path).pipe(Effect.mapError(unusable("cannot be read")))
      if ((mode & 0o077) !== 0) return yield* unusable("others can open it; run chmod 600")()
      const text = yield* files.readFileString(path).pipe(Effect.mapError(unusable("cannot be read")))

      return yield* Schema.decodeEffect(Schema.fromJsonString(SettingsFile))(text, { onExcessProperty: "error" }).pipe(
        // A schema error quotes the value it refused, which can be a key.
        Effect.mapError(unusable("does not match bridge/settings.example.json")),
      )
    }),
  )
