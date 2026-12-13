import { describe, expect, it } from "vitest";
import type { Version } from "@/lib/storage/types";
import { OTHERS_SEE_CHANGES_MS, othersSeeChanges, pendingAgentChanges, recentForOthers } from "../review";

// Alex Morgan's agent changed the file; Sam Taylor opens it too.
const claude = { userId: "u_alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } };
const sam = { userId: "u_sam", name: "Sam Taylor", agent: null };
const AT = "2026-12-13T10:00:00.000Z";

function version(n: number, createdBy: Version["createdBy"], createdAt = AT): Version {
  return { nodeId: "inventory", version: n, size: 10, contentHash: "a".repeat(64), createdAt, createdBy, restoredFrom: null };
}

describe("an agent's changes, for someone it didn't work for", () => {
  const versions = [version(2, claude), version(1, sam)];

  it("are marked for a day after the newest of them", () => {
    const changes = pendingAgentChanges(versions, null)!;
    const at = Date.parse(AT);
    expect(othersSeeChanges(changes, at + 60_000)).toBe(true);
    expect(othersSeeChanges(changes, at + OTHERS_SEE_CHANGES_MS - 1)).toBe(true);
    expect(othersSeeChanges(changes, at + OTHERS_SEE_CHANGES_MS)).toBe(false);
    // Before the history loads: the file's own last change.
    expect(recentForOthers(AT, at + 60_000)).toBe(true);
    expect(recentForOthers(undefined, at)).toBe(false);
  });

  it("are never theirs to keep: only the run's person gets them as a review", () => {
    expect(pendingAgentChanges(versions, null, "u_sam")).toBeNull();
    expect(pendingAgentChanges(versions, null, "u_alex")?.userId).toBe("u_alex");
    // With no viewer: the marks anyone sees.
    expect(pendingAgentChanges(versions, null)?.userId).toBe("u_alex");
  });
});
