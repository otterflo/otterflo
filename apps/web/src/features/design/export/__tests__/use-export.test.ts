import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StorageNode, TreeResponse } from "@/lib/storage/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import type { LoadedDesign } from "../../extensions";

/*
 * Save on a design somebody shared with this person: `exports` is made in the folder that was
 * shared, or in their own Private, and the toast's Show opens it.
 */

const MINE = "22222222-2222-8222-8222-222222222221";
const THEIRS = "33333333-3333-8333-8333-333333333331";
const author = { id: "u1", name: "Alex Morgan", agent: null } as unknown as StorageNode["updatedBy"];
const folder = (id: string, parentId: string | null, path: string, rootId: string): StorageNode => ({
  id,
  parentId,
  rootId,
  kind: "folder",
  name: path.split("/").pop()!,
  path,
  size: null,
  mediaType: null,
  version: 1,
  updatedAt: "2026-12-04T09:00:00.000Z",
  updatedBy: author,
});
const mine = folder(MINE, null, "/Private", MINE);

let state = emptyTree;
const load = vi.fn((delta: TreeResponse) => {
  state = loadTree(state, delta);
});
const createNode = vi.fn(async ({ parentId, name }: { parentId: string; name: string }) => {
  const parent = state.nodes.get(parentId)!;
  return folder("exports", parentId, `${parent.path}/${name}`, parent.rootId);
});
const exportDesign = vi.fn(async (_workspace: string, _design: string, { saveTo }: { saveTo?: string }) => ({ kind: "saved" as const, files: [{ path: `${saveTo}/Offer.png`, nodeId: "file" }] }));
const toast = { success: vi.fn(), error: vi.fn() };

vi.mock("@otterflo/ui/components/sonner", () => ({ toast }));
vi.mock("@/lib/api/use-workspace", () => ({ useActiveWorkspace: () => ({ workspace: { id: "ws_1" } }) }));
vi.mock("@/lib/storage/workspace-storage", () => ({ useWorkspaceStorage: () => ({ tree: { getState: () => state, load }, storage: { createNode } }) }));
const showFolder = vi.fn();
vi.mock("../../designs/use-show-folder", () => ({ useShowFolder: () => showFolder }));
vi.mock("../api", () => ({ exportDesign, saveBlob: vi.fn() }));

const { useExporter } = await import("../use-export");
const { saveFolderChoices } = await import("../folders");

function exporter() {
  let made: ReturnType<typeof useExporter>;
  const Probe = () => {
    made = useExporter({ nodeId: "offer", name: "Offer", artboards: [] } as unknown as LoadedDesign);
    return null;
  };
  renderToStaticMarkup(createElement(Probe));
  return made!;
}

describe("saving an export of a design somebody shared", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ["in the folder it was shared in", [folder("pitch", "sharers", "/Shared with you/Pitch", THEIRS), folder("offer", "pitch", "/Shared with you/Pitch/Offer", THEIRS)], "pitch", "/Shared with you/Pitch/exports"],
    ["in their own Private when it was shared by itself", [folder("offer", "sharers", "/Shared with you/Offer", THEIRS)], MINE, "/Private/exports"],
  ])("makes exports %s, saves there and shows it", async (_where, shared, parentId, path) => {
    state = loadTree(emptyTree, { full: true, cursor: "1", nodes: [mine, ...shared], removed: [] });

    expect(await exporter().save({ artboards: ["artboard"], format: "png", scale: 2 }, saveFolderChoices(state, "offer")[0]!)).toBe(true);

    expect(createNode).toHaveBeenCalledExactlyOnceWith({ parentId, name: "exports", kind: "folder" });
    expect(exportDesign).toHaveBeenCalledExactlyOnceWith("ws_1", "offer", expect.objectContaining({ saveTo: path }));
    expect(toast.error).not.toHaveBeenCalled();
    const [title, { action }] = toast.success.mock.calls[0]! as [string, { action: { onClick: () => void } }];
    expect(title).toBe("Saved Offer.png");

    action.onClick();
    expect(showFolder).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "exports" }));
  });
});
