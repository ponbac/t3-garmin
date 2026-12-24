import { Schema } from "effect"
import { Shell } from "../src/Thread.ts"

/** Ten in the morning. Every time in these tests is told from here. */
export const NOW = "2026-12-24T10:00:00.000Z"
export const ago = (hours: number) => new Date(Date.parse(NOW) - hours * 3_600_000).toISOString()

/** A finished thread the user has read, as T3 sends it. Tests change what they are about. */
export const wireShell = (id: string, changes: Partial<typeof Shell.Encoded> = {}): typeof Shell.Encoded => ({
  id,
  projectId: "project",
  title: `Thread ${id}`,
  status: "completed",
  lineage: { relationshipToParent: null, rootThreadId: id, parentThreadId: null },
  latestRunId: "run-1",
  latestRunStartedAt: ago(3),
  latestRunCompletedAt: ago(2),
  pendingRuntimeRequest: null,
  settledOverride: null,
  lastVisitedAt: ago(1),
  updatedAt: ago(2),
  ...changes,
})

export const shell = (...args: Parameters<typeof wireShell>): Shell => Schema.decodeSync(Shell)(wireShell(...args))
