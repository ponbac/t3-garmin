import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import { BridgeSettings, layerFile } from "../src/Settings.ts"

const KEY = "f".repeat(64)
const settings = (watchKey: string) =>
  JSON.stringify({ watchKey, port: 18499, replies: [], machines: [{ name: "a", url: "http://a", token: "secret" }] })

const load = Effect.fnUntraced(function* (text: string, mode: number) {
  const files = yield* FileSystem.FileSystem
  const path = yield* files.makeTempFileScoped()
  yield* files.writeFileString(path, text)
  yield* files.chmod(path, mode)
  return yield* BridgeSettings.pipe(Effect.provide(layerFile(path)))
}, Effect.provide(BunServices.layer))

describe("the settings file", () => {
  it.effect("lets the watch write only where that is asked for", () =>
    Effect.gen(function* () {
      const [machine] = (yield* load(settings(KEY), 0o600)).machines
      expect(machine.writes).toBe(false)
    }),
  )

  it.effect("is refused when others can open it, and its keys never show in the reason", () =>
    Effect.gen(function* () {
      expect((yield* load(settings(KEY), 0o644).pipe(Effect.flip)).message).toContain("chmod 600")
      const { message } = yield* load(settings("not-a-key"), 0o600).pipe(Effect.flip)
      expect(message).toContain("does not match")
      expect(message).not.toMatch(/not-a-key|secret/)
    }),
  )
})
