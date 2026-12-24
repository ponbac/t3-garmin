import { describe, expect, it } from "@effect/vitest"
import { ends, gist, opening, plain, shorten } from "../src/WatchText.ts"

describe("an agent's Markdown on a watch", () => {
  const cases: ReadonlyArray<[string, string, string]> = [
    ["emphasis and code", "The **fix** is in `src/a.ts`, *not* __there__.", "The fix is in src/a.ts, not there."],
    ["names with underscores and stars", "Set MAX_ROW_COUNT to 2 * 3 * 4.", "Set MAX_ROW_COUNT to 2 * 3 * 4."],
    [
      "names with two underscores",
      "Is Flags__Pay__On set in https://x.test/__init__.py?",
      "Is Flags__Pay__On set in https://x.test/__init__.py?",
    ],
    ["links", "See [PR 12](https://x.test/a_(b)) and <https://y.test>.", "See PR 12 and https://y.test."],
    ["a file link", "In [http.ts:42](/a/http.ts:42).", "In http.ts:42."],
    ["headings and rules", "## Done\n\n---\n\nAll good.", "Done\nAll good."],
    ["lists", "- one\n  - two\n1. three", "\u2022 one\n\u2022 two\n1. three"],
    ["checkboxes", "- [x] staging\n- [ ] production", "\u2022 [x] staging\n\u2022 [ ] production"],
    ["a code block", "Run:\n\n```sh\nrm -rf x\n```\n\nThen wait.", "Run:\n(code)\nThen wait."],
    ["a code block that was cut off", "Run:\n```sh\nls", "Run:\n(code)"],
    ["a table", "| A | B |\n| --- | :-: |\n| 1 | 2 |", "A \u2013 B\n1 \u2013 2"],
    ["an image", "![Before](a.png)", "(image: Before)"],
    ["a quote, or a comparison", "> Mind the gap\n>= 30 ms?", "> Mind the gap\n> = 30 ms?"],
    [
      "signs the watch cannot draw",
      "\u2705 a \u2192 b \ud83d\ude80 caf\u00e9 \u00e5\u00e4\u00f6",
      "a -> b caf\u00e9 \u00e5\u00e4\u00f6",
    ],
    ["comparisons are not tags", "if a < b and c > d", "if a < b and c > d"],
  ]

  it.each(cases)("%s", (_, markdown, text) => {
    expect(plain(markdown).text).toBe(text)
  })

  it("cuts at a word, and says so", () => {
    expect(shorten("one two three four", 16)).toBe("one two three\u2026")
    expect(shorten("one two", 7)).toBe("one two")
  })

  it("keeps the end of a long message, where the agent asks", () => {
    const text = ends(`It is done. ${"More about it. ".repeat(100)}\nShall I merge it?`, 900)

    expect(text.length).toBeLessThanOrEqual(900)
    expect(text).toMatch(/^It is done\. .*\u2026\n\(more in T3 Code\)\n\u2026.*\nShall I merge it\?$/)
    expect(ends("Done. Shall I merge it?", 900)).toBe("Done. Shall I merge it?")
  })

  it("opens a card on one line", () => {
    expect(opening("**Done.**\n\n- a\n- b", 50)).toBe("Done. a b")
  })
})

describe("a question on a card", () => {
  const context = "The dry run moved all invoices but four, and those have no payments."

  it("stays whole when it fits", () => {
    expect(gist(`${context} Skip them?`, 200)).toBe(`${context} Skip them?`)
  })

  it.each([
    ["the end", `${context} How should they be treated?`],
    ["the start", `How should they be treated?\n\n${context}`],
    ["the middle", `${context} How should they be treated? ${context}`],
  ])("is cut down to the sentence that asks, when that is at %s", (_, question) => {
    expect(gist(question, 60)).toBe("\u2026How should they be treated?")
  })

  it("starts from the top when no sentence asks", () => {
    expect(gist(`${context} Pick one.`, 36)).toBe("The dry run moved all invoices but\u2026")
  })
})
