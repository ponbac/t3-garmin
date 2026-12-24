import { Schema } from "effect"
import { createHash } from "node:crypto"
import { ThreadId } from "./Thread.ts"
import { drawable, oneLine, type Plain, plain, shorten } from "./WatchText.ts"

// Checked against some hundreds of real questions: all fit, and all but one label in fifty.
const QUESTION = 1200
const LABEL = 180
const NOTE = 300
/** All the texts of one request together, which cross Bluetooth in one go. */
const REQUEST = 6000

/** A question as T3 holds it. */
export const Asked = Schema.Struct({
  id: Schema.String,
  header: Schema.String,
  question: Schema.String,
  options: Schema.Array(
    Schema.Struct({
      label: Schema.String,
      description: Schema.String,
      value: Schema.optional(Schema.String),
      preview: Schema.optional(Schema.String),
    }),
  ),
  multiSelect: Schema.optional(Schema.Boolean),
  minSelections: Schema.optional(Schema.Finite),
  required: Schema.optional(Schema.Boolean),
})
export interface Asked extends Schema.Schema.Type<typeof Asked> {}

/** Everything one agent asks at once. The questions are answered together. */
export interface Request {
  readonly id: string
  readonly questions: ReadonlyArray<Asked>
}

/**
 * A request as the watch shows it, answered on `thread`. `best` marks the option the agent recommends. A question with
 * `many` has checkboxes: it takes `least` picks or more, or none at all when it is `optional`.
 */
export const Ask = Schema.Struct({
  id: Schema.String,
  thread: ThreadId,
  questions: Schema.Array(
    Schema.Struct({
      text: Schema.String,
      many: Schema.Boolean,
      least: Schema.Int,
      optional: Schema.Boolean,
      options: Schema.Array(Schema.Struct({ label: Schema.String, note: Schema.String, best: Schema.Boolean })),
    }),
  ),
})
export interface Ask extends Schema.Schema.Type<typeof Ask> {}

/** The options picked on the watch, by index, one list for each question. */
export const Picks = Schema.Array(Schema.Array(Schema.Int))
export type Picks = typeof Picks.Type

const RECOMMENDED = /\s*\((?:recommended|rekommenderas|rekommenderat)\)\s*$/i

/** T3's request ids run to hundreds of characters. The watch only has to hand one back. */
export const shortId = (id: string): string => createHash("sha256").update(id).digest("hex").slice(0, 16)

/** How many picks T3's own apps accept for a question. */
const rule = ({ multiSelect, minSelections, required }: Asked) =>
  multiSelect
    ? { many: true, least: minSelections ?? 1, optional: required !== true }
    : { many: false, least: 1, optional: false }

/** What T3 calls a question whose agent gave it no header. */
const NO_HEADER = "question"

/**
 * What a question says, for the watch. T3 Code shows the header above it, and some agents put there what it is about, or
 * all of it.
 */
export const wording = ({ header, question }: Asked): Plain => {
  if (header.trim().toLowerCase() === NO_HEADER) return plain(question)
  const topic = drawable(header)
  const { text, isWhole } = plain(question)

  return { text: `${topic.text}${/[.?!:]$/.test(topic.text) ? "" : ":"} ${text}`, isWhole: isWhole && topic.isWhole }
}

/** What T3 gets when an option is picked. */
const valueOf = ({ value, label }: Asked["options"][number]) => value ?? label

/**
 * A question for the watch, or null when the user could not tell there what is asked and what each option is. T3 Code
 * shows a label as it is and a question as Markdown.
 */
const toQuestion = (asked: Asked): Ask["questions"][number] | null => {
  const question = wording(asked)
  const options = asked.options.map((option) => {
    const label = drawable(option.label.replace(RECOMMENDED, ""))
    const note = drawable(option.description === option.label ? "" : option.description)

    return {
      label: oneLine(label.text),
      note: shorten(oneLine(note.text), NOTE),
      best: RECOMMENDED.test(option.label),
      value: valueOf(option),
      isWhole: label.isWhole && note.isWhole && !option.preview,
    }
  })
  const isClear =
    question.isWhole &&
    question.text.length > 0 &&
    question.text.length <= QUESTION &&
    options.length > 0 &&
    options.every(({ label, isWhole }) => isWhole && label.length > 0 && label.length <= LABEL) &&
    new Set(options.map(({ label }) => label)).size === options.length &&
    new Set(options.map(({ value }) => value)).size === options.length

  return isClear
    ? {
        ...rule(asked),
        text: question.text,
        options: options.map(({ label, note, best }) => ({ label, note, best })),
      }
    : null
}

/**
 * The request for the watch, or null when it has to be answered in T3 Code: a question wants the user's own words, or
 * would not show whole.
 */
export const toAsk = (request: Request, thread: ThreadId): Ask | null => {
  const questions = request.questions.flatMap((question) => toQuestion(question) ?? [])
  const ids = new Set(request.questions.map(({ id }) => id))
  const isWhole =
    questions.length === request.questions.length && Buffer.byteLength(JSON.stringify(questions)) <= REQUEST

  // T3 files answers under the question's id, so two questions with one id cannot be told apart.
  return questions.length > 0 && isWhole && ids.size === questions.length
    ? { id: shortId(request.id), thread, questions }
    : null
}

/** T3's answer for the options picked from a question, or null when they do not answer it. */
const toAnswer = (question: Asked, picked: ReadonlyArray<number>): string | ReadonlyArray<string> | null => {
  const values = [...new Set(picked)].flatMap((at) => {
    const option = question.options[at]
    return option ? [valueOf(option)] : []
  })
  const { many, least, optional } = rule(question)
  const [only] = values
  if (values.length !== picked.length) return null
  if (many) return values.length >= least || (optional && values.length === 0) ? values : null

  return only !== undefined && values.length === 1 ? only : null
}

/** T3's answers for what was picked from a request `toAsk` gave, or null when the picks do not answer every question. */
export const toAnswers = (
  { questions }: Request,
  picks: Picks,
): Record<string, string | ReadonlyArray<string>> | null => {
  const answers = questions.flatMap((question, index) => {
    const answer = toAnswer(question, picks[index] ?? [])
    return answer === null ? [] : [[question.id, answer] as const]
  })

  return answers.length === questions.length && picks.length === questions.length ? Object.fromEntries(answers) : null
}
