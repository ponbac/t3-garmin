import type { Asked } from "../src/Question.ts"
import type { State } from "../src/Thread.ts"

/** A thread as the demo starts with it. `minutes` is how long it has been in its state. */
export interface Thread {
  readonly minutes: number
  readonly state: State
  readonly project: string
  readonly title: string
  readonly text: string
  readonly questions?: ReadonlyArray<Asked> | undefined
  /** Whether a message waits in its queue. */
  readonly isQueued?: boolean
  /** Whether it asks something else at every look, so that its card is never up to date. */
  readonly asksAnew?: boolean
}

const thread = (minutes: number, state: State, project: string, title: string, text: string): Thread => ({
  minutes,
  state,
  project,
  title,
  text,
})

const option = (label: string, description = label) => ({ label, description })

const asks = (
  minutes: number,
  project: string,
  title: string,
  ...questions: ReadonlyArray<Omit<Asked, "id">>
): Thread => ({
  ...thread(minutes, "asks", project, title, ""),
  questions: questions.map((question, index) => ({ id: `question-${index}`, ...question })),
})

const merge = asks(3, "harbor-api", "Rate limits for the public API", {
  header: "Question",
  question: "CI is green and the review is done. Should I merge the rate limits now?",
  options: [
    option("Merge and deploy (Recommended)", "Goes live in about five minutes. A rollback is one command."),
    option("Merge, deploy tomorrow", "Merges now and leaves the deploy to the morning release at nine."),
    option("Wait", "Leaves the pull request open."),
  ],
})

const migration = asks(
  26,
  "ledger",
  "Move invoices to the new schema",
  {
    header: "Question",
    question:
      "The dry run moved 48,210 of 48,214 invoices. Four have a currency the new table does not allow (XXX), all from the 2019 import. They have no payments and nothing links to them. How should the migration treat them? The rest can go in tonight's window either way, and the old table stays as it is until you say otherwise.",
    options: [
      option(
        "Skip the four and write them to a report (Recommended)",
        "The migration finishes tonight. The four stay in the old table and are listed in the pull request.",
      ),
      option("Allow XXX in the new table", "Loosens the constraint for all invoices. Hard to tighten later."),
      option("Stop and let me look first", "Nothing is migrated tonight."),
    ],
  },
  {
    multiSelect: true,
    header: "Checks",
    question: "Which checks should run before the switch?",
    options: [
      option("Row counts", "Seconds."),
      option("Sums per customer", "About four minutes."),
      option("Full comparison", "About forty minutes, and it slows the site down a little."),
    ],
  },
)

const anew: Thread = {
  ...asks(1, "harbor-api", "Clean up old branches", {
    header: "Cleanup",
    question: "Delete the branch with the unreleased work?",
    options: [option("Delete it", "It cannot be brought back."), option("Keep it")],
  }),
  asksAnew: true,
}

const longest = asks(
  2,
  "ledger",
  "Pick the reviewers",
  {
    header: "Review",
    multiSelect: true,
    minSelections: 2,
    required: true,
    question: "Who should review the change to the totals?",
    options: [
      option(
        "Everyone who touched the rounding rules in the last year, starting with those who still work on the ledger, and ask the accountant to confirm the examples before anything is merged",
        "Slow, and the safest. The change has waited for months, so another week does no harm. Everyone gets a short list of what to look at, and I remind them after two days. The totals of last year are compared before and after, and anything that differs by more than a cent is listed in the pull request.",
      ),
      // As wide as a label can be, and too wide for the watch.
      option("W".repeat(180), "Nobody."),
      option("The team lead", "A day."),
    ],
  },
  {
    header: "Focus",
    multiSelect: true,
    question: "What should they look at?",
    options: [
      option("The totals"),
      option("The tests"),
      option("The names"),
      // Its label leaves no room for its note.
      option(Array.from({ length: 9 }, (_, at) => `ProductionGroup0${at + 1}`).join(" "), "Production only."),
    ],
  },
)

const command = asks(4, "ledger", "Remove the test customers", {
  header: "Question",
  question: "Run this in production?\n\n```sql\nDELETE FROM customers WHERE test;\n```",
  options: [option("Run it"), option("Wait")],
})

// Longer than the bridge lets through, with a word that takes several lines.
const wordy = thread(
  6,
  "done",
  "atlas",
  "Find where the tiles are slow",
  `The slow ones all come from https://tiles.example.com/${"v2/satellite/".repeat(14)}latest.png\n\n${"Each request is a little late, and they wait for each other. ".repeat(25)}`,
)

const queued: Thread = {
  ...thread(7, "done", "harbor-web", "Compress the images", "Stopped, as you asked. Half of the images are done."),
  isQueued: true,
}

const bare = thread(5, "failed", "atlas", "A thread with nothing in it", "")

const done = thread(
  8,
  "done",
  "harbor-web",
  "Fix the flaky checkout test",
  "The checkout test no longer fails now and then. It clicked **Pay** before the price had loaded, so about one run in thirty paid zero.\n\nI made the button wait for the price, which also fixes it for customers on slow connections, and ran the test 200 times without a failure.\n\n- Pull request 412 is up as a draft\n- CI is green\n- Nothing else changed in the checkout\n\nTwo other tests use the same shortcut. They have not failed yet, but they will. Do you want me to fix them in the same pull request?",
)
const short = thread(41, "done", "dotfiles", "Update the terminal theme", "Done. Both themes use the new colours.")
const failed = thread(
  14,
  "failed",
  "ledger",
  "Nightly export to the accountant",
  "The export stopped at the upload. The server answered 403, so the key has probably expired.",
)
const working = thread(12, "working", "harbor-api", "Trace slow search queries", "Comparing the two query plans.")
const second = thread(1, "working", "atlas", "Weekly dependency updates", "Running the tests.")
const waiting = thread(35, "waiting", "harbor-web", "Release 4.2", "Waits for the deploy to finish.")
const read = thread(95, "read", "atlas", "Map tiles load twice", "Fixed and merged. Tiles load once.")
const older = thread(320, "read", "ledger", "Round totals the same way", "All totals now round half to even.")

/** What the bridge finds. `old` counts finished threads the watch leaves out, and `away` names machines that are off. */
export interface Scene {
  readonly threads: ReadonlyArray<Thread>
  readonly old: number
  readonly away: ReadonlyArray<string>
  /** Whether T3 says no to everything that is sent. */
  readonly refuses?: boolean
}

export const sceneNames = ["busy", "one", "quiet", "empty", "refuses", "odd", "partly"] as const
export type SceneName = (typeof sceneNames)[number]

/** The states of the world the app must look right in. */
export const scenes: Record<SceneName, Scene> = {
  busy: {
    away: ["studio"],
    old: 14,
    threads: [merge, migration, failed, done, short, working, second, waiting, read, older],
  },
  one: { away: [], old: 0, threads: [merge] },
  quiet: { away: [], old: 26, threads: [working, second, read, older] },
  empty: { away: [], old: 0, threads: [] },
  refuses: { away: [], old: 3, threads: [merge, done, working], refuses: true },
  odd: { away: ["studio"], old: 0, threads: [anew, longest, command, bare, queued, wordy] },
  partly: { away: ["studio"], old: 0, threads: [working, read] },
}
