import { describe, expect, it } from "vitest";
import {
  anchorLabel,
  chatForComment,
  commentMentions,
  countsLabel,
  countThreads,
  filterThreads,
  numberThreads,
  openCommentsLabel,
  removeComment,
  shortAgo,
  upsertComment,
  type DesignComment,
  type Thread,
} from "../threads";

const now = new Date("2026-11-25T12:00:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

function comment(id: string, overrides: Partial<DesignComment> = {}): DesignComment {
  return {
    id,
    nodeId: "design-1",
    parentId: null,
    anchor: { artboard: "k3f9x2ab", oid: "a1b2c3", x: 10, y: 20 },
    body: `Comment ${id}`,
    author: { id: "u1", name: "Alex Morgan" },
    agent: null,
    mentions: [],
    resolvedAt: null,
    resolvedBy: null,
    createdAt: ago(60),
    editedAt: null,
    ...overrides,
  };
}

const story: Thread = { root: comment("c1", { createdAt: ago(120) }), replies: [comment("r1", { parentId: "c1", createdAt: ago(4) })] };
const linkedin: Thread = { root: comment("c2", { createdAt: ago(12) }), replies: [] };
const instagram: Thread = { root: comment("c3", { createdAt: ago(200), resolvedAt: ago(30) }), replies: [] };
const threads = [linkedin, instagram, story];

describe("the number of open comments, on top of a design", () => {
  it("counts them, and is the panel's name when there are none", () => {
    expect([0, 1, 3].map(openCommentsLabel)).toEqual(["Comments", "1 comment", "3 comments"]);
  });
});

describe("counts", () => {
  it("counts open and resolved threads", () => {
    expect(countThreads(threads)).toEqual({ open: 2, resolved: 1 });
  });

  it("writes the header's counts", () => {
    expect(countsLabel({ open: 2, resolved: 1 })).toBe("2 open · 1 resolved");
    expect(countsLabel({ open: 3, resolved: 0 })).toBe("3 open");
    expect(countsLabel({ open: 0, resolved: 0 })).toBe("None yet");
  });
});

describe("numberThreads", () => {
  it("numbers threads by when they started, so numbers stay put", () => {
    const numbers = numberThreads(threads);
    expect(numbers.get("c3")).toBe(1);
    expect(numbers.get("c1")).toBe(2);
    expect(numbers.get("c2")).toBe(3);
  });
});

describe("filterThreads", () => {
  it("shows open threads by latest activity, then resolved ones", () => {
    expect(filterThreads(threads, "all").map((thread) => thread.root.id)).toEqual(["c1", "c2", "c3"]);
  });

  it("filters to open or resolved", () => {
    expect(filterThreads(threads, "open").map((thread) => thread.root.id)).toEqual(["c1", "c2"]);
    expect(filterThreads(threads, "resolved").map((thread) => thread.root.id)).toEqual(["c3"]);
  });
});

describe("anchorLabel", () => {
  const names = () => ({ artboard: "Story", layer: "Logo shapes" });

  it("names the artboard and the layer", () => {
    expect(anchorLabel({ artboard: "k", oid: "a", x: 0, y: 0 }, names)).toBe("Story · Logo shapes");
  });

  it("names only the artboard for a pin on it", () => {
    expect(anchorLabel({ artboard: "k", x: 0, y: 0 }, names)).toBe("Story");
  });

  it("says so when there is no pin or the artboard is gone", () => {
    expect(anchorLabel(null, names)).toBe("Whole design");
    expect(anchorLabel({ artboard: "k", oid: "a", x: 0, y: 0 }, () => ({ artboard: null, layer: null }))).toBe("Removed artboard");
  });
});

describe("shortAgo", () => {
  it("writes short times", () => {
    expect(shortAgo(ago(0), now)).toBe("now");
    expect(shortAgo(ago(4), now)).toBe("4m");
    expect(shortAgo(ago(150), now)).toBe("3h");
    expect(shortAgo(ago(60 * 24 * 2), now)).toBe("2d");
    expect(shortAgo("2026-11-01T12:00:00Z", now)).toBe("Nov 1");
    expect(shortAgo(null, now)).toBe("");
  });
});

describe("upsertComment and removeComment", () => {
  const list = { threads, counts: countThreads(threads) };

  it("adds a new thread at the top", () => {
    const next = upsertComment(list, comment("c4", { createdAt: ago(0) }));
    expect(next.threads[0]!.root.id).toBe("c4");
    expect(next.counts).toEqual({ open: 3, resolved: 1 });
  });

  it("adds a reply to its thread, and replaces one it already has", () => {
    const added = upsertComment(list, comment("r2", { parentId: "c2" }));
    expect(added.threads.find((thread) => thread.root.id === "c2")!.replies.map((reply) => reply.id)).toEqual(["r2"]);
    const edited = upsertComment(list, comment("r1", { parentId: "c1", body: "edited" }));
    expect(edited.threads.find((thread) => thread.root.id === "c1")!.replies).toHaveLength(1);
    expect(edited.threads.find((thread) => thread.root.id === "c1")!.replies[0]!.body).toBe("edited");
  });

  it("replaces a resolved root and recounts", () => {
    const next = upsertComment(list, comment("c2", { resolvedAt: ago(0) }));
    expect(next.counts).toEqual({ open: 1, resolved: 2 });
  });

  it("removes a thread with its root, or just a reply", () => {
    expect(removeComment(list, "c1").threads.map((thread) => thread.root.id)).toEqual(["c2", "c3"]);
    expect(removeComment(list, "r1").threads.find((thread) => thread.root.id === "c1")!.replies).toEqual([]);
  });
});

describe("mentions on a comment", () => {
  it("reads objects and strings", () => {
    expect(commentMentions({ mentions: ["agent:claude-code", { type: "user", id: "u1" }, "nonsense"] })).toEqual([
      { type: "agent", id: "claude-code" },
      { type: "user", id: "u1" },
    ]);
  });

  it("finds the chat an agent mention started", () => {
    expect(chatForComment({ mentions: [{ type: "agent", id: "claude-code", name: "Claude Code" }], chatId: "chat-1" })).toBe("chat-1");
    expect(chatForComment({ mentions: [{ type: "agent", id: "claude-code" }], chatId: null })).toBeNull();
    expect(chatForComment({ mentions: [{ type: "user", id: "u1" }], chatId: "chat-1" })).toBeNull();
  });
});
