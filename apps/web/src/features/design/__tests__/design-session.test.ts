import { QueryClient } from "@tanstack/react-query";
import { parseManifest } from "@otterflo/design";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree, type TreeState } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { nodeDelta, removedDelta } from "../../files/tree-ops";
import { designFiles } from "../model/design-files";
import { DesignSession } from "../use-design";

vi.mock("@otterflo/ui/components/sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const html = (id: string, name: string, x: number) =>
  `<div data-artboard data-oid="${id}" data-name="${name}" data-x="${x}" data-y="0" style="width: 360px; height: 720px;"></div>`;

const FILES = [
  { nodeId: "n1", id: "aaaaaaaa", name: "team.html", html: html("aaaaaaaa", "Team", 0) },
  { nodeId: "n2", id: "bbbbbbbb", name: "sent.html", html: html("bbbbbbbb", "Sent", 480) },
  { nodeId: "n3", id: "cccccccc", name: "phone.html", html: html("cccccccc", "Phone", 960) },
];

/** A design of three artboards with a storage service in memory. */
function open(undelete: (nodeId: string) => Promise<StorageNode>) {
  const texts = new Map(FILES.map((file) => [file.nodeId, file.html]));
  texts.set("json", JSON.stringify({ format: 1, order: FILES.map((file) => file.id), files: Object.fromEntries(FILES.map((file) => [file.id, file.name])), bindings: {} }));
  const nodes = new Map<string, StorageNode>(
    [
      node({ id: "g", name: "General", kind: "folder" }),
      node({ id: "d", name: "Invite screen", kind: "folder", parentId: "g", rootId: "g" }),
      node({ id: "json", name: "design.json", parentId: "d", rootId: "g" }),
      node({ id: "ab", name: "artboards", kind: "folder", parentId: "d", rootId: "g" }),
      ...FILES.map((file) => node({ id: file.nodeId, name: file.name, parentId: "ab", rootId: "g" })),
    ].map((each) => [each.id, each]),
  );
  let tree: TreeState = loadTree(emptyTree, fullTree([...nodes.values()]));
  const applyNode = (stored: StorageNode) => {
    nodes.set(stored.id, stored);
    tree = loadTree(tree, nodeDelta(tree, stored)!);
  };
  const storage = {
    getText: vi.fn(async (nodeId: string) => ({ text: texts.get(nodeId)!, version: nodes.get(nodeId)!.version!, mediaType: null, contentHash: "" })),
    createFile: vi.fn(async ({ parentId, name, body }: { parentId: string; name: string; body: string }) => {
      const made = node({ id: `made-${name}`, name, parentId, rootId: "g" });
      texts.set(made.id, body);
      return { node: made, version: { version: 1 } };
    }),
    undelete: vi.fn(undelete),
  };
  const actions = {
    save: vi.fn(async (nodeId: string, text: string, base: number) => {
      texts.set(nodeId, text);
      applyNode({ ...nodes.get(nodeId)!, version: base + 1 });
      return { result: { node: nodes.get(nodeId)!, version: { version: base + 1 } } };
    }),
    remove: vi.fn(async (nodeId: string) => {
      tree = loadTree(tree, removedDelta(tree, nodeId)!);
      return true;
    }),
  };
  const session = new DesignSession({
    folderId: "d",
    workspaceId: "w",
    storage: storage as never,
    queryClient: new QueryClient(),
    actions: actions as never,
    tree: () => tree,
    applyNode,
    dropNode: () => {},
  });
  /** What the app does after each change of the tree. */
  const sync = async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      session.sync(designFiles(tree, "d", { manifest: session.getSnapshot().manifest, known: session.knownIds() }));
      await vi.advanceTimersByTimeAsync(0);
    }
  };
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(5_000);
    await sync();
  };
  return { session, storage, actions, sync, settle, nodes, manifest: () => parseManifest(texts.get("json")!), text: (nodeId: string) => texts.get(nodeId)! };
}

const names = (session: DesignSession) => session.getSnapshot().artboards.map((artboard) => artboard.tree.name);

describe("a design's artboards", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("brings a deleted artboard back as the same file, at its place in the order", async () => {
    const design = open(async (nodeId) => design.nodes.get(nodeId)!);
    await design.sync();
    expect(names(design.session)).toEqual(["Team", "Sent", "Phone"]);

    const bringBack = await design.session.deleteArtboard("aaaaaaaa");
    await design.settle();
    expect(names(design.session)).toEqual(["Sent", "Phone"]);
    expect(design.manifest().order).toEqual(["bbbbbbbb", "cccccccc"]);

    await bringBack!();
    await design.settle();
    expect(names(design.session)).toEqual(["Team", "Sent", "Phone"]);
    expect(design.manifest()).toMatchObject({ order: ["aaaaaaaa", "bbbbbbbb", "cccccccc"], files: { aaaaaaaa: "team.html" } });
    expect(design.session.getSnapshot().artboards[0]).toMatchObject({ id: "aaaaaaaa", nodeId: "n1" });
    expect(design.storage.createFile).not.toHaveBeenCalled();
  });

  it("keeps an edit that hadn't saved when the artboard was deleted, and its undo", async () => {
    const design = open(async (nodeId) => design.nodes.get(nodeId)!);
    await design.sync();
    design.session.apply("bbbbbbbb", [{ op: "attrs", oid: "bbbbbbbb", attrs: { name: "On its way" } }]);
    const bringBack = await design.session.deleteArtboard("bbbbbbbb");
    await design.settle();
    await bringBack!();
    await design.settle();
    expect(names(design.session)).toEqual(["Team", "On its way", "Phone"]);
    expect(design.text("n2")).toContain("On its way");
    design.session.undo("bbbbbbbb");
    expect(names(design.session)).toEqual(["Team", "Sent", "Phone"]);
  });

  it("makes the artboard again where its file can't come back", async () => {
    const design = open(async () => {
      throw new ApiError("storage", 409, "parent_gone", "Its folder is gone");
    });
    await design.sync();
    const bringBack = await design.session.deleteArtboard("bbbbbbbb");
    await design.settle();
    await bringBack!();
    await design.settle();
    expect(names(design.session)).toEqual(["Team", "Sent", "Phone"]);
    expect(design.manifest().order).toEqual(["aaaaaaaa", "bbbbbbbb", "cccccccc"]);
    expect(design.storage.createFile).toHaveBeenCalledTimes(1);
  });

  it("puts a copy where it is told to, last in the order", async () => {
    const design = open(async () => node({ id: "x", name: "x" }));
    await design.sync();
    const copy = await design.session.duplicateArtboard("aaaaaaaa", { x: 1440, y: 0 });
    await design.settle();
    const last = design.session.getSnapshot().artboards.at(-1)!;
    expect(last.id).toBe(copy);
    expect(last.tree).toMatchObject({ name: "Team", x: 1440, y: 0, width: 360, height: 720 });
    expect(design.manifest().order).toEqual(["aaaaaaaa", "bbbbbbbb", "cccccccc", copy]);
  });
});
