import { describe, expect, it } from "vitest";
import type { Version } from "@/lib/storage/types";
import { designReview, reviewedVersion, reviewSummary, rewindActions } from "../review-state";

const claude = { id: "claude-code", name: "Claude Code" };
const person = { userId: "u_wren", name: "Wren Calloway", agent: null };
const agent = { userId: "u_wren", name: "Wren Calloway", agent: claude };

const version = (n: number, by: typeof person | typeof agent): Version =>
  ({ version: n, createdBy: by, createdAt: `2026-11-25T10:0${n}:00.000Z`, size: 10, mediaType: "text/html", contentHash: "a".repeat(64), restoredFrom: null }) as unknown as Version;

describe("Keep and Rewind for a design", () => {
  const files = [
    // Made by the agent.
    { nodeId: "n-new", artboard: "vqxrmbzk", versions: [version(1, agent)], reviewed: null },
    // A person's, then the agent's two changes.
    { nodeId: "n-li", artboard: "zfzh7c6d", versions: [version(1, person), version(2, agent), version(3, agent)], reviewed: null },
    // Kept already.
    { nodeId: "n-ig", artboard: "4oqczs6o", versions: [version(1, person), version(2, agent)], reviewed: 2 },
    // The manifest rides along, without counting.
    { nodeId: "n-manifest", artboard: null, versions: [version(1, person), version(2, agent)], reviewed: null },
  ];

  it("counts the new and the changed artboards", () => {
    const review = designReview(files);
    expect(review.created).toBe(1);
    expect(review.changed).toBe(1);
    expect(review.items.map((item) => item.nodeId)).toEqual(["n-new", "n-li", "n-manifest"]);
    expect(review.agent).toEqual(claude);
    expect(reviewSummary(review)).toBe("1 new artboard · 1 change");
  });

  it("words the bar", () => {
    expect(reviewSummary({ created: 3, changed: 0 })).toBe("3 new artboards");
    expect(reviewSummary({ created: 0, changed: 2 })).toBe("2 changes");
    expect(reviewSummary({ created: 0, changed: 0 })).toBe("1 change");
  });

  it("rewinds a changed file to before the agent, and deletes one it made", () => {
    expect(rewindActions(designReview(files))).toEqual([
      { kind: "delete", nodeId: "n-new", latest: 1, agent: claude },
      { kind: "restore", nodeId: "n-li", version: 1, latest: 3, agent: claude },
      { kind: "restore", nodeId: "n-manifest", version: 1, latest: 2, agent: claude },
    ]);
  });

  it("has nothing to review once a person wrote last", () => {
    expect(designReview([{ nodeId: "n", artboard: "a", versions: [version(1, agent), version(2, person)], reviewed: null }]).items).toEqual([]);
  });

  it("counts a file reviewed up to the newer of the server's review and this device's Keep", () => {
    expect(reviewedVersion(3, 2)).toBe(3);
    expect(reviewedVersion(undefined, 2)).toBe(2);
    expect(reviewedVersion(null, undefined)).toBeNull();
  });
});
