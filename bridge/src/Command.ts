import { Schema } from "effect"
import { ThreadId } from "./Thread.ts"

/**
 * Made on the watch once per press and repeated on every retry. T3 keeps a receipt per command, so a command that is
 * sent again is answered with what the first one did and nothing happens twice.
 */
export const RequestId = Schema.String.check(Schema.isPattern(/^[a-z0-9]{8,40}$/)).pipe(Schema.brand("RequestId"))
export type RequestId = typeof RequestId.Type

/** The command id T3 files its receipt under. */
export const CommandId = Schema.String.pipe(Schema.brand("CommandId"))
export type CommandId = typeof CommandId.Type

export const commandId = (request: RequestId): CommandId => CommandId.make(`t3-garmin:${request}`)

const target = { commandId: CommandId, threadId: ThreadId }

/** The four of T3's commands the watch can cause. */
export const Command = Schema.Union([
  Schema.Struct({
    type: Schema.tag("message.dispatch"),
    ...target,
    messageId: Schema.String,
    text: Schema.String,
    attachments: Schema.Tuple([]),
    dispatchMode: Schema.Struct({ type: Schema.Literal("queue_after_active") }),
    createdBy: Schema.Literal("user"),
    creationSource: Schema.Literal("mobile"),
  }),
  Schema.Struct({
    type: Schema.tag("runtime-request.respond"),
    ...target,
    requestId: Schema.String,
    answers: Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  }),
  // T3 refuses when another run has started since, so a thread that went on is not put away unseen.
  Schema.Struct({
    type: Schema.tag("thread.settle"),
    ...target,
    expectedLatestRunId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.tag("thread.visit"),
    ...target,
    visitedAt: Schema.DateTimeUtcFromString,
    opened: Schema.Literal(true),
  }),
]).pipe(Schema.toTaggedUnion("type"))
export type Command = typeof Command.Type
