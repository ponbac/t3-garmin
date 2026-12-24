import { describe, expect, it } from "@effect/vitest"
import { DateTime } from "effect"
import { listed, pick, type State } from "../src/Thread.ts"
import { ago, NOW, shell } from "./shell.ts"

const now = DateTime.makeUnsafe(NOW)
const question = (hours: number, kind = "user_input") => ({
  pendingRuntimeRequest: { id: "q", kind, createdAt: ago(hours) },
})
const subagentOf = (parent: string, root: string) => ({
  lineage: { relationshipToParent: "subagent", rootThreadId: root, parentThreadId: parent },
})
const states = (...shells: Parameters<typeof listed>[0]) =>
  Object.fromEntries(listed(shells, now).map((item) => [item.shell.id, item.state]))

describe("what a thread wants", () => {
  const cases: ReadonlyArray<[string, Parameters<typeof shell>[1], State | undefined]> = [
    ["finished and opened since", {}, "read"],
    ["finished after it was last opened", { lastVisitedAt: ago(5) }, "done"],
    ["never opened, so T3 does not call it unread", { lastVisitedAt: null }, "read"],
    ["a scheduled check with nothing to say", { lastVisitedAt: ago(5), latestRunQuiet: true }, "read"],
    ["failed after it was last opened", { status: "failed", lastVisitedAt: ago(5) }, "failed"],
    ["failed and seen", { status: "failed" }, "read"],
    ["running", { status: "running", activityRunStartedAt: ago(0.5) }, "working"],
    ["running, but only waits for another thread", { status: "running", blockedOnThreadWait: true }, "waiting"],
    ["finished with a subagent still going", { pendingBackgroundTasks: [{ kind: "subagent" }] }, "waiting"],
    ["finished with a dev server still up", { pendingBackgroundTasks: [{ kind: "command" }] }, "read"],
    ["a question while the run goes on", { status: "running", ...question(1) }, "asks"],
    ["an approval", { status: "waiting", ...question(1, "command") }, "asks"],
    ["a request T3 answers itself", { status: "running", ...question(1, "dynamic_tool_call") }, "working"],
    ["settled", { settledOverride: "settled", lastVisitedAt: ago(5) }, undefined],
    ["snoozed", { snoozedUntil: ago(-5), snoozedAt: ago(1), lastVisitedAt: ago(5) }, undefined],
    [
      "snoozed with the question already there",
      { snoozedUntil: ago(-5), snoozedAt: ago(1), ...question(2) },
      undefined,
    ],
    ["snoozed, then asked something new", { snoozedUntil: ago(-5), snoozedAt: ago(2), ...question(1) }, "asks"],
    [
      "snoozed while waiting for one thing, and now for another",
      {
        snoozedUntil: ago(-5),
        snoozedAt: ago(1),
        pendingBackgroundTasks: [2, 0.5].map((hours) => ({
          kind: "command",
          needsUserAction: true,
          needsUserActionAt: ago(hours),
        })),
      },
      "asks",
    ],
    ["snoozed after it failed", { status: "failed", snoozedUntil: ago(-5), snoozedAt: ago(1) }, undefined],
    [
      "failed during its snooze, which would still last",
      { status: "failed", snoozedUntil: ago(-5), snoozedAt: ago(3), lastVisitedAt: ago(4) },
      "failed",
    ],
    [
      "failed during its snooze and seen before that would have been over",
      { status: "failed", snoozedUntil: ago(0.5), snoozedAt: ago(3), lastVisitedAt: ago(1) },
      "read",
    ],
    ["back from a snooze", { snoozedUntil: ago(0.5), snoozedAt: ago(9) }, "woke"],
    ["archived", { archivedAt: ago(1), ...question(1) }, undefined],
    ["delegated from another machine", { delegatedFrom: { threadId: "there" }, lastVisitedAt: ago(5) }, undefined],
    ["delegated from another machine, with a question", { delegatedFrom: { threadId: "t" }, ...question(1) }, "asks"],
    [
      "waiting for the user to sign in",
      { pendingBackgroundTasks: [{ kind: "command", awaited: true, needsUserAction: true }] },
      "asks",
    ],
  ]

  it.each(cases)("%s", (_, changes, expected) => {
    expect(states(shell("a", changes)).a).toBe(expected)
  })

  it.each([
    ["ended after the snooze, which was over first", { snoozedUntil: ago(3), latestRunCompletedAt: ago(2) }],
    ["failed before it was snoozed", { status: "failed", snoozedUntil: ago(2), latestRunCompletedAt: ago(4.5) }],
  ])("one visit covers all the news of a thread that %s", (_, changes) => {
    const news = { snoozedAt: ago(4), lastVisitedAt: ago(5), ...changes }
    const [item] = listed([shell("a", news)], now)
    const lastVisitedAt = item && DateTime.formatIso(item.until)

    expect(item?.state).not.toBe("read")
    expect(states(shell("a", { ...news, lastVisitedAt })).a).toBe("read")
  })

  it("a question comes before a sign-in that has waited longer", () => {
    const tasks = [{ kind: "command", needsUserAction: true, needsUserActionAt: ago(3) }]
    const [item] = listed([shell("a", { ...question(1), pendingBackgroundTasks: tasks })], now)

    expect(item?.pending?.id).toBe("q")
  })

  it("a subagent's question belongs to the fork it works for, not to the thread that was forked", () => {
    const fork = { lineage: { relationshipToParent: "fork", rootThreadId: "original", parentThreadId: "original" } }
    const found = listed(
      [
        shell("original"),
        shell("fork", { ...fork, status: "running" }),
        shell("helper", { ...subagentOf("fork", "original"), status: "running" }),
        shell("deeper", { ...subagentOf("helper", "original"), status: "waiting", ...question(1) }),
      ],
      now,
    )

    expect(found.map(({ shell: { id }, state, pending }) => [id, state, pending?.thread])).toEqual([
      ["original", "read", undefined],
      ["fork", "asks", "deeper"],
    ])
  })
})

describe("what fits on the watch", () => {
  const item = (state: State, hours: number) => ({ state, since: DateTime.makeUnsafe(ago(hours)) })

  it("puts questions first, then what ended today, and counts the unread ones it leaves out", () => {
    const { shown, more } = pick(
      [
        item("read", 1),
        item("working", 0.1),
        item("done", 3),
        item("done", 30),
        item("woke", 700),
        item("failed", 2),
        item("asks", 60),
        item("asks", 1),
        ...[4, 5, 6].map((hours) => item("read", hours)),
      ],
      now,
      12,
    )

    expect(shown).toEqual([
      item("asks", 1),
      item("asks", 60),
      item("failed", 2),
      item("done", 3),
      item("working", 0.1),
      item("read", 1),
      item("read", 4),
      item("read", 5),
    ])
    expect(more).toBe(2)
  })

  it("counts what the row limit cuts", () => {
    const { shown, more } = pick(
      [1, 2, 3].map((hours) => item("done", hours)),
      now,
      2,
    )

    expect([shown.length, more]).toEqual([2, 1])
  })
})
