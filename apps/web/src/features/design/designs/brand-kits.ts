import { childrenOf, getNode, nodeAtPath, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { designOf } from "@/features/files/open-node";
import { DEFAULT_KIT_PATH, TOKENS_FILE } from "../brand-kit/kit-folder";
import { lastDesignChange } from "../preview/preview-model";
import { listDesigns, newestFirst, type DesignEntry } from "./list";

/*
 * Brand kits among the designs: the company's own folder and every other one with a tokens.json
 * (../brand-kit/kit-folder.ts). A kit stands on the wall and in the side panel like a design.
 */

const folderCache = new WeakMap<TreeState, TreeNode[]>();

/** The folders that are brand kits. One with nothing in it yet is only a folder, and what lies in a design is the design's. */
function kitFolders(state: TreeState): TreeNode[] {
  const cached = folderCache.get(state);
  if (cached) return cached;
  const kits = new Map<string, TreeNode>();
  const add = (folder: TreeNode | null | undefined) => {
    if (folder?.kind === "folder" && folder.parentId !== null && childrenOf(state, folder.id).length > 0 && !designOf(state, folder.id)) kits.set(folder.id, folder);
  };
  add(nodeAtPath(state, DEFAULT_KIT_PATH));
  for (const node of state.nodes.values()) {
    if (node.kind === "file" && node.parentId && node.name.toLowerCase() === TOKENS_FILE) add(getNode(state, node.parentId));
  }
  const list = [...kits.values()];
  folderCache.set(state, list);
  return list;
}

const ENDING = /(^|\s)brand([\s-]?kit)?$/i;

/** "Acme brand kit", also for a name that says some of that already. */
export function kitTitle(name: string): string {
  const owner = name.replace(ENDING, "").trim();
  return owner ? `${owner} brand kit` : "Brand kit";
}

/** Whose kit a folder is: the company's own, or the one of what the folder is called or lies in. */
function ownerOf(state: TreeState, folder: TreeNode, company: string): string {
  if ((pathOf(state, folder.id) ?? folder.path).toLowerCase() === DEFAULT_KIT_PATH.toLowerCase()) return company;
  const around = folder.parentId ? getNode(state, folder.parentId) : undefined;
  return folder.name.replace(ENDING, "").trim() || (around?.name ?? "");
}

/** Every brand kit the tree holds. `company` names the workspace's own. A kit's tokens.json may know a better name; its tile reads that. */
export function listBrandKits(state: TreeState, company: string): DesignEntry[] {
  return kitFolders(state)
    .map((node): DesignEntry => {
      const path = pathOf(state, node.id) ?? node.path;
      const change = lastDesignChange(state, node.id) ?? { at: node.updatedAt, by: node.updatedBy };
      return {
        node,
        stem: kitTitle(ownerOf(state, node, company)),
        folderPath: path.slice(0, path.lastIndexOf("/")) || "/",
        updatedAt: change.at,
        updatedBy: change.by,
        isKit: true,
      };
    })
    .sort(newestFirst);
}

/** What Designs holds: every design and every brand kit, newest change first. */
export function listEverything(state: TreeState, company: string): DesignEntry[] {
  return [...listDesigns(state), ...listBrandKits(state, company)].sort(newestFirst);
}

/** The folders of all of them, in no order. */
export const everyDesign = (state: TreeState): TreeNode[] => [...listDesigns(state).map(({ node }) => node), ...kitFolders(state)];

/** How many of them there are. */
export const designCount = (state: TreeState): number => everyDesign(state).length;

/** Whether a folder is one of the kits on the wall. */
export const isBrandKit = (state: TreeState, folderId: string): boolean => kitFolders(state).some(({ id }) => id === folderId);

/** The design or the kit something lies in, or is. */
export function designOrKitOf(state: TreeState, nodeId: string): TreeNode | null {
  const design = designOf(state, nodeId);
  if (design) return design;
  for (let node = getNode(state, nodeId); node; node = node.parentId ? getNode(state, node.parentId) : undefined) {
    if (isBrandKit(state, node.id)) return node;
  }
  return null;
}
