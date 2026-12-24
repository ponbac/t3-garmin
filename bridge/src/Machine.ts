import { Effect, Schema } from "effect"

/** A short name for a computer that runs T3 Code. It is the first half of a thread's address on the watch. */
export const MachineName = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,30}$/)).pipe(
  Schema.brand("MachineName"),
)
export type MachineName = typeof MachineName.Type

/** Where a machine's T3 Code answers, and the token it issued for the bridge. */
export const Machine = Schema.Struct({
  name: MachineName,
  url: Schema.String.check(Schema.isPattern(/^https?:\/\/[^/]+$/)),
  token: Schema.RedactedFromValue(Schema.NonEmptyString),
  /** Whether the watch may answer, reply, settle and mark as read here. The token then needs `orchestration:operate`. */
  writes: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
})
export interface Machine extends Schema.Schema.Type<typeof Machine> {}
