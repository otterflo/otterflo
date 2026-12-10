import { describe, expect, it } from "vitest";
import { parseUsage } from "@/features/spend/api";
import { treeCostLine } from "../words";

/* Usage's top runs with the agents a run started (contracts/spend.md, "Usage"). */

const topRun = (extra: Record<string, unknown>) =>
  parseUsage({
    month: "2026-12",
    scope: "workspace",
    topRuns: [
      {
        runId: "run-lead",
        kind: "chat",
        chatId: "chat-1",
        taskId: null,
        agent: { id: "claude-code", name: "Claude Code" },
        model: { provider: "anthropic", id: "claude-opus-5-5" },
        person: { userId: "u-alex", name: "Alex Morgan" },
        team: null,
        status: "finished",
        costCents: 120,
        inputTokens: 1,
        outputTokens: 1,
        createdAt: "2026-12-06T10:00:00.000Z",
        contentHidden: false,
        ...extra,
      },
    ],
  }).topRuns[0]!;

describe("a lead in Usage's top runs", () => {
  it("reads how many agents its tree started and what the tree cost", () => {
    expect(topRun({ helpers: 3, treeCostCents: 412 })).toMatchObject({ helpers: 3, treeCostCents: 412, costCents: 120 });
    // A server from before runs started runs: a run alone.
    expect(topRun({})).toMatchObject({ helpers: 0, treeCostCents: 120 });
    expect(topRun({ helpers: -2, treeCostCents: "lots" })).toMatchObject({ helpers: 0, treeCostCents: 120 });
  });

  it("says it in the app's words", () => {
    expect(treeCostLine({ helpers: 3, treeCostCents: 412, costCents: 120 })).toBe("Started 3 subagents · $4.12 in all");
    expect(treeCostLine({ helpers: 1, treeCostCents: 120, costCents: 120 })).toBe("Started 1 subagent");
    expect(treeCostLine({ helpers: 0, treeCostCents: 120, costCents: 120 })).toBeNull();
  });
});
