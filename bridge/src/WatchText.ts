/** What Roboto on the watch can draw: Latin letters, and the punctuation agents use. */
const UNDRAWABLE = /[^\n\u0020-\u007e\u00a0-\u017f\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac]/gu

/** Text for the watch. `isWhole` is false when something the reader may need did not make it. */
export interface Plain {
  readonly text: string
  readonly isWhole: boolean
}

/** Text without Markdown, as the watch can draw it. Signs it has no glyph for are written out or dropped. */
export const drawable = (text: string): Plain => {
  const known = text
    .replace(/[\u2192\u21d2\u27a1]/g, "->")
    .replace(/[\u2010\u2011]/g, "-")
    .replace(/\u2212/g, "\u2013")
    .replace(/\u2264/g, "<=")
    .replace(/\u2265/g, ">=")
    .replace(/\u2260/g, "!=")
    .replace(/\u2248/g, "~")
  const drawn = known.replace(UNDRAWABLE, "")

  return {
    text: drawn
      .replace(/[ \t\u00a0]+/g, " ")
      .replace(/ *\n\s*/g, "\n")
      .trim(),
    isWhole: drawn === known,
  }
}

/** A sign no font has. It stands before what the watch can't show, so `drawable` drops it and knows of the loss. */
const LOST = "\ue000"

const RAW_HTML = /^<[a-z/!?][^]*>$/i

const block = (text: string) => `\n${text}\n`

/**
 * Turns an agent's Markdown into the plain text a watch can show. Code blocks and pictures become a word in brackets
 * and links keep their label. Raw HTML stays as it is, but T3 Code would show something else.
 */
export const plain = (markdown: string): Plain =>
  drawable(
    Bun.markdown.render(
      markdown,
      {
        // Raw HTML within a line comes as a text of its own, and so does what stands in backticks.
        text: (text) => (RAW_HTML.test(text) ? LOST + text : text),
        codespan: (text) => text.replaceAll(LOST, ""),
        html: (text) => block(LOST + text),
        code: () => block(`${LOST}(code)`),
        image: (label) => `${LOST}(${label ? `image: ${label}` : "image"})`,
        strikethrough: (text) => `~~${text}~~`,
        heading: block,
        paragraph: block,
        hr: () => "\n",
        blockquote: (text) => block(`> ${text.trim().replace(/\s*\n\s*/g, "\n> ")}`),
        list: block,
        listItem: (text, { ordered, start = 1, index, checked }) => {
          const sign = ordered ? `${start + index}.` : "\u2022"
          const box = checked === undefined ? "" : checked ? "[x] " : "[ ] "

          return `${sign} ${box}${text.trim()}\n`
        },
        th: (text) => ` \u2013 ${text}`,
        td: (text) => ` \u2013 ${text}`,
        tr: (cells) => `${cells.slice(3)}\n`,
        table: block,
      },
      { autolinks: true },
    ),
  )

/** Text cut to at most `max` characters, at a word when there is one near. What is cut ends in an ellipsis. */
export const shorten = (text: string, max: number): string => {
  if (text.length <= max) return text
  const head = text.slice(0, max - 1)
  const word = head.search(/\s\S*$/)

  return `${(word > max * 0.7 ? head.slice(0, word) : head).trimEnd()}\u2026`
}

/** How much of a long message's end is kept. The last paragraph of nearly every real one fits. */
const END = 500

/** A message of at most `max` characters, without its middle if it is longer. Agents ask at the end. */
export const ends = (text: string, max: number): string => {
  if (text.length <= max) return text
  const gap = "\n(more in T3 Code)\n\u2026"
  const end = text.slice(-END)

  return shorten(text, max - END - gap.length) + gap + end.slice(end.search(/\s/) + 1)
}

/** The text with its line breaks as spaces. */
export const oneLine = (text: string): string => text.replace(/\n(?:\u2022 )?/g, " ")

/** One line for a card: a message's opening. */
export const opening = (markdown: string, max: number): string => shorten(oneLine(plain(markdown).text), max)

/**
 * One line for a card that asks: the question whole, or else the sentence that asks. Agents explain first, so a long
 * question's opening rarely says what they want to know. A leading ellipsis marks what was left out.
 */
export const gist = (text: string, max: number): string => {
  const asks = text.split(/(?<=[.?!:])\s+|\n/).findLast((sentence) => sentence.endsWith("?"))

  return text.length <= max || asks === undefined ? shorten(oneLine(text), max) : shorten(`\u2026${asks}`, max)
}
