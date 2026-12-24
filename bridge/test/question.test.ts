import { describe, expect, it } from "@effect/vitest"
import { type Asked, toAnswers, toAsk, wording } from "../src/Question.ts"
import { ThreadId } from "../src/Thread.ts"

const option = (label: string) => ({ label, description: "Why." })
const asked = (changes: Partial<Asked> = {}): Asked => ({
  id: "q",
  header: "Question",
  question: "Which ones?",
  options: ["One", "Two", "Three"].map(option),
  ...changes,
})
const ask = (...questions: ReadonlyArray<Asked>) => toAsk({ id: "request", questions }, ThreadId.make("a"))

describe("how many picks a question takes", () => {
  // T3's own apps decide this in `resolvePendingUserInputAnswer`. The watch goes by `least` and `optional`.
  const cases: ReadonlyArray<[string, Partial<Asked>, object, ReadonlyArray<number>]> = [
    ["one of several", {}, { many: false, least: 1, optional: false }, [1]],
    ["checkboxes", { multiSelect: true }, { many: true, least: 1, optional: true }, [0, 1, 2, 3]],
    [
      "checkboxes that need an answer",
      { multiSelect: true, required: true },
      { many: true, least: 1, optional: false },
      [1, 2, 3],
    ],
    ["none, or at least two", { multiSelect: true, minSelections: 2 }, { least: 2, optional: true }, [0, 2, 3]],
    ["at least two", { multiSelect: true, minSelections: 2, required: true }, { least: 2, optional: false }, [2, 3]],
  ]

  it.each(cases)("%s", (_, changes, rule, accepted) => {
    const question = asked(changes)
    const counts = [0, 1, 2, 3]

    expect(ask(question)?.questions[0]).toMatchObject(rule)
    expect(
      counts.filter((count) => toAnswers({ id: "request", questions: [question] }, [counts.slice(0, count)])),
    ).toEqual(accepted)
  })
})

describe("what a question says", () => {
  const cases: ReadonlyArray<[string, string, string, string]> = [
    ["what it is about, from the header", "Production", "Apply this?", "Production: Apply this?"],
    ["a header that asks", "Stop here?", "The agent has a question.", "Stop here? The agent has a question."],
    ["a header much like a word in the question", "Prod", "Deploy the product page?", "Prod: Deploy the product page?"],
    ["no header", "Question", "Which ones?", "Which ones?"],
  ]

  it.each(cases)("%s", (_, header, question, text) => {
    expect(wording(asked({ header, question }))).toEqual({ text, isWhole: true })
  })
})

it("an explanation is not Markdown, so its signs are part of it", () => {
  const description = "Deploys [site](https://production.test) with __all__ flags."

  expect(ask(asked({ options: [{ label: "Go", description }] }))?.questions[0]?.options[0]?.note).toBe(description)
})

describe("what the watch may ask", () => {
  const long = (length: number) => "x".repeat(length)
  const cases: ReadonlyArray<[string, ReadonlyArray<Asked>, boolean]> = [
    ["the longest that shows whole", [asked({ question: long(1200), options: [option(long(180))] })], true],
    ["a question that would be cut", [asked({ question: long(1201) })], false],
    ["an option that would be cut", [asked({ options: [option(long(181))] })], false],
    ["options that look the same on the watch", [asked({ options: ["One\nmore", "One more"].map(option) })], false],
    [
      "options that are the same to T3",
      [asked({ options: ["One", "Two"].map((label) => ({ ...option(label), value: "x" })) })],
      false,
    ],
    [
      "an option with something to look at",
      [asked({ options: [{ ...option("One"), preview: "DROP TABLE customers" }, option("Two")] })],
      false,
    ],
    ["an option the watch has no letters for", [asked({ options: ["One", "\u{1F680}"].map(option) })], false],
    ["a header the watch would lose a part of", [asked({ header: "Question \u{1F1F8}\u{1F1EA}" })], false],
    ["what stands in backticks", [asked({ question: "Replace `<Button>` with `<!-- it -->` or `__it__`?" })], true],
    ["signs that can be written out", [asked({ options: ["\u2264 10 GB \u2192 keep", "Drop"].map(option) })], true],
    ["a block of code", [asked({ question: "Run this?\n```\nDELETE\n```" })], false],
    ["a picture", [asked({ question: "Like this? ![](a.png)" })], false],
    ["a tag that would vanish", [asked({ question: "Drop the List<string>?" })], false],
    ["an explanation with a lost sign", [asked({ options: [{ label: "One", description: "\u221e retries" }] })], false],
    ["two questions T3 cannot tell apart", [asked(), asked({ question: "And now?" })], false],
    ["a question for the user's own words", [asked(), asked({ id: "r", options: [] })], false],
    [
      "more than one answer can carry",
      Array.from({ length: 8 }, (_, at) => asked({ id: `${at}`, question: long(1200) })),
      false,
    ],
  ]

  it.each(cases)("%s", (_, questions, fits) => {
    expect(ask(...questions) !== null).toBe(fits)
  })
})
