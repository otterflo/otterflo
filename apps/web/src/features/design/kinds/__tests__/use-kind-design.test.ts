import { describe, expect, it } from "vitest";
import { ConflictError, type StorageClient } from "@/lib/storage/client";
import type { StorageNode, Version } from "@/lib/storage/types";
import { findChild, type TreeNode } from "@/lib/tree/tree-state";
import { createTreeStore } from "@/lib/tree/tree-store";
import { PREVIEW_FILE, PREVIEW_MEDIA_TYPE } from "../preview-refresh";
import { writeDesignFile } from "../use-kind-design";
import { makePng } from "./png";

/*
 * The write Export and the picture share: a file into the design folder, made or saved over the
 * version the tree has, taken into the tree at once, its version returned.
 */

const by = { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null };
const at = "2026-12-13T10:00:00.000Z";
const node = (id: string, name: string, parentId: string | null, extra: Partial<TreeNode> = {}): TreeNode => ({ id, parentId, rootId: "r-hw", kind: "file", name, path: "", version: 1, updatedAt: at, updatedBy: by, ...extra });

function workspace(nodes: TreeNode[]) {
  const tree = createTreeStore();
  tree.load({ full: true, cursor: "7", removed: [], nodes: [node("r-hw", "Hardware", null, { kind: "folder", version: null }), node("d-case", "Enclosure", "r-hw", { kind: "folder", version: null }), ...nodes] });
  const calls: Array<{ op: string; nodeId?: string; name?: string; baseVersion?: number; mediaType?: string; body: unknown }> = [];
  const commit = (id: string, name: string, version: number) => ({
    node: node(id, name, "d-case", { version, mediaType: PREVIEW_MEDIA_TYPE, updatedAt: "2026-12-13T10:00:05.000Z" }) as StorageNode,
    version: { nodeId: id, version, size: 10, contentHash: "h", createdAt: at, createdBy: by } as Version,
  });
  let conflict = false;
  const storage = {
    createFile: async (input: { parentId: string; name: string; body: unknown; mediaType?: string }) => {
      calls.push({ op: "create", name: input.name, mediaType: input.mediaType, body: input.body });
      return commit("n-new", input.name, 1);
    },
    saveContent: async (nodeId: string, body: unknown, options: { baseVersion: number; mediaType?: string }) => {
      calls.push({ op: "save", nodeId, baseVersion: options.baseVersion, mediaType: options.mediaType, body });
      if (conflict) throw new ConflictError("Someone saved a newer version", { nodeId, version: options.baseVersion + 1 } as Version, null);
      return commit(nodeId, "preview.png", options.baseVersion + 1);
    },
    createNode: async () => {
      throw new Error("no folders here");
    },
  } as unknown as StorageClient;
  return {
    session: { storage, tree },
    calls,
    conflictNext() {
      conflict = true;
    },
  };
}

describe("writing preview.png into a design", () => {
  it("makes it at the design's top as a PNG when there's none, and the tree has it at once", async () => {
    const { session, calls } = workspace([]);
    const png = makePng();
    await expect(writeDesignFile(session, "d-case", PREVIEW_FILE, png, PREVIEW_MEDIA_TYPE)).resolves.toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ op: "create", name: "preview.png", mediaType: "image/png" });
    const body = calls[0]!.body as Blob;
    expect(body.type).toBe("image/png");
    expect(new Uint8Array(await body.arrayBuffer())).toEqual(png);
    expect(findChild(session.tree.getState(), "d-case", "preview.png")).toMatchObject({ id: "n-new", version: 1 });
  });

  it("saves a new version over the one the tree has", async () => {
    const { session, calls } = workspace([node("n-preview", "preview.png", "d-case", { version: 4 })]);
    await expect(writeDesignFile(session, "d-case", PREVIEW_FILE, makePng(), PREVIEW_MEDIA_TYPE)).resolves.toBe(5);
    expect(calls[0]).toMatchObject({ op: "save", nodeId: "n-preview", baseVersion: 4, mediaType: "image/png" });
    expect(findChild(session.tree.getState(), "d-case", "preview.png")).toMatchObject({ id: "n-preview", version: 5 });
  });

  it("rejects when someone saved a newer one first, and leaves the tree alone", async () => {
    const { session, conflictNext } = workspace([node("n-preview", "preview.png", "d-case", { version: 4 })]);
    conflictNext();
    await expect(writeDesignFile(session, "d-case", PREVIEW_FILE, makePng(), PREVIEW_MEDIA_TYPE)).rejects.toBeInstanceOf(ConflictError);
    expect(findChild(session.tree.getState(), "d-case", "preview.png")).toMatchObject({ version: 4 });
  });

  it("refuses a path that leaves the design", async () => {
    const { session, calls } = workspace([]);
    await expect(writeDesignFile(session, "d-case", "../preview.png", makePng(), PREVIEW_MEDIA_TYPE)).rejects.toThrow("Not a path in the design");
    expect(calls).toHaveLength(0);
  });
});
