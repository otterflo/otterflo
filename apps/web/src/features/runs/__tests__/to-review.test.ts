import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FilesStore } from "@/features/files/files-store";
import { keepVersions } from "@/features/files/review";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { groupReviewFiles, reviewFiles, runWaits } from "../to-review";
import { ALEX, fileNode, SAM } from "./helpers";

const CLAUDE = { id: "claude-code", name: "Claude Code" };
const OTTERFLO = { id: "otterflo", name: "Otterflo" };

const tree = loadTree(emptyTree, {
  full: true,
  cursor: "12",
  removed: [],
  nodes: [
    fileNode("n-emails", "/Marketing/emails.md", { ...ALEX, agent: CLAUDE, runId: "run-1" }, 3, "2026-12-03T09:58:00.000Z"),
    fileNode("n-subjects", "/Marketing/subject lines.md", { ...ALEX, agent: CLAUDE, runId: "run-1" }, 1, "2026-12-03T09:58:10.000Z"),
    fileNode("n-ad", "/Marketing/Instagram feed ad 4:5.html", { ...ALEX, agent: OTTERFLO, runId: "run-2" }, 5, "2026-12-03T09:59:00.000Z"),
    // An agent's change from before runs were recorded.
    fileNode("n-old", "/Marketing/notes.md", { ...ALEX, agent: CLAUDE, runId: null }, 2, "2026-12-02T09:00:00.000Z"),
    // Alex's own save: nothing to review.
    fileNode("n-mine", "/Marketing/plan.md", { ...ALEX }, 4),
    // Sam's agent's change waits for Sam.
    fileNode("n-sam", "/Sales/pipeline.md", { ...SAM, agent: CLAUDE, runId: "run-sam" }, 2),
  ],
});

describe("To review", () => {
  it("lists every file an agent changed for the person that they haven't reviewed, newest first", () => {
    const files = reviewFiles(tree, ALEX.userId, () => null);
    expect(files.map((file) => file.nodeId)).toEqual(["n-ad", "n-subjects", "n-emails", "n-old"]);
    expect(files[0]).toMatchObject({ path: "/Marketing/Instagram feed ad 4:5.html", version: 5, runId: "run-2", agent: OTTERFLO });
  });

  it("never shows another person's pending changes", () => {
    expect(reviewFiles(tree, ALEX.userId, () => null).some((file) => file.nodeId === "n-sam")).toBe(false);
    expect(reviewFiles(tree, SAM.userId, () => null).map((file) => file.nodeId)).toEqual(["n-sam"]);
  });

  it("says whether anything of a run still waits: kept, rewound or changed since, it doesn't", () => {
    const files = reviewFiles(tree, ALEX.userId, () => null);
    expect(runWaits(files, "run-1", CLAUDE.id)).toBe(true);
    expect(runWaits(files, "run-2", OTTERFLO.id)).toBe(true);
    // Both of run-1's files kept: nothing of it waits, though run-2's still does.
    const kept = reviewFiles(tree, ALEX.userId, (nodeId) => (nodeId === "n-emails" ? 3 : nodeId === "n-subjects" ? 1 : null));
    expect(runWaits(kept, "run-2", OTTERFLO.id)).toBe(true);
    // Claude Code's change from before runs were recorded may be run-1's: it still waits for it.
    expect(runWaits(kept, "run-1", CLAUDE.id)).toBe(true);
    const none = kept.filter((file) => file.nodeId !== "n-old");
    expect(runWaits(none, "run-1", CLAUDE.id)).toBe(false);
    // A run whose file someone changed since (the newest version isn't its own) has nothing left.
    const edited = loadTree(tree, { full: false, cursor: "13", removed: [], nodes: [fileNode("n-ad", "/Marketing/Instagram feed ad 4:5.html", { ...ALEX }, 6)] });
    expect(runWaits(reviewFiles(edited, ALEX.userId, () => null), "run-2", OTTERFLO.id)).toBe(false);
  });

  it("groups the files by the run that made them, else by agent", () => {
    const groups = groupReviewFiles(reviewFiles(tree, ALEX.userId, () => null));
    expect(groups.map((group) => [group.key, group.files.map((file) => file.nodeId)])).toEqual([
      ["run:run-2", ["n-ad"]],
      ["run:run-1", ["n-subjects", "n-emails"]],
      ["agent:claude-code", ["n-old"]],
    ]);
  });

  it("leaves out what was kept here or on the server, at the agent's version or later", () => {
    const reviewed: Record<string, number> = { "n-emails": 3, "n-ad": 4 };
    const files = reviewFiles(tree, ALEX.userId, (nodeId) => reviewed[nodeId] ?? null);
    expect(files.map((file) => file.nodeId)).toEqual(["n-ad", "n-subjects", "n-old"]);
  });
});

describe("Keep all, on this device", () => {
  const writes: string[] = [];
  const saved = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  beforeEach(() => {
    writes.length = 0;
    saved.clear();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => {
          writes.push(key);
          saved.set(key, value);
        },
        removeItem: (key: string) => saved.delete(key),
      },
    });
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("marks every listed file kept in one write of the kept map", () => {
    const store = new FilesStore("ws-keep");
    let changes = 0;
    store.subscribe(() => changes++);
    const files = reviewFiles(tree, ALEX.userId, (nodeId) => store.getSnapshot().kept[nodeId] ?? null);
    store.keepMany(files.map((file) => ({ nodeId: file.nodeId, version: file.version })));
    expect(writes.filter((key) => key === "otterflo.files.ws-keep.kept")).toHaveLength(1);
    expect(changes).toBe(1);
    expect(store.getSnapshot().kept).toEqual({ "n-ad": 5, "n-subjects": 1, "n-emails": 3, "n-old": 2 });
    // The count moves at once: nothing waits now.
    expect(reviewFiles(tree, ALEX.userId, (nodeId) => store.getSnapshot().kept[nodeId] ?? null)).toEqual([]);
  });

  it("keeps the newer of what was kept and what is kept now", () => {
    const kept = { "n-emails": 4 };
    expect(keepVersions(kept, [{ nodeId: "n-emails", version: 3 }])).toBe(kept);
    expect(keepVersions(kept, [{ nodeId: "n-emails", version: 3 }, { nodeId: "n-ad", version: 5 }])).toEqual({ "n-emails": 4, "n-ad": 5 });
  });
});
