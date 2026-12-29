import { designDisplayName } from "@otterflo/design";
import { taskFileParts } from "@/features/chats/change-rows";
import { BUILT_IN_AGENT_ID } from "@/lib/agents/agents";
import { ancestorsOf, descendantIds, getNode, nodeAtPath, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { displayNameOfPath, findSkillFile, isDesignNode, isMemoryFile, isSkillNode, isTaskFilePath } from "../display-name";
import { itemTitleOf, markerTitle, skillTitleOf } from "../item-titles";
import { PREVIEW_FILE } from "@/features/design/kinds/preview-refresh";
import { itemTitle } from "@/features/home/words";
import type { HomePerson, HomeSuggestion, SuggestionReason } from "./api";

/*
 * What Home shows of the workspace's files (contracts/product-api.md, "Files Home", "In the web app"):
 * each as one thing, whatever it is made of. Files inside a design count as the design, and a skill's
 * files as the skill. Each shows by its title (../item-titles.ts): a skill's, a project's, a memory
 * file's place. Plain TypeScript over the tree, so each rule is tested on its own.
 */

/**
 * What a row or a card is about: a file, a design or a skill as one item, or a memory file, as the
 * tree has it now, or as its last change left it once deleted.
 */
export interface HomeFile {
  /** The node it opens: the file, the design's folder or the skill's. */
  nodeId: string;
  /** Its name in the tree, which its icon and kind go by. */
  name: string;
  /** What it is called on screen: a skill's title, a project.md's project, a task's title without its key, "Fernway memory" (../item-titles.ts). */
  title: string;
  path: string;
  rootId: string;
  mediaType: string | null;
  kind: "file" | "design" | "skill" | "memory";
  /** Deleted since. */
  gone: boolean;
  /** The node its icon is kept on, when not its own: a project.md's folder (features/icons). */
  iconId?: string;
  /** A skill's SKILL.md: what its card previews and reads its title from. */
  pageId?: string;
}

interface NodeRef {
  nodeId: string;
  name: string;
  path: string;
  rootId: string;
  mediaType: string | null;
  nodeKind: "file" | "folder";
}

const parentPath = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const timeOf = (iso: string) => Date.parse(iso) || 0;

function designFile(design: TreeNode, state: TreeState): HomeFile {
  const name = designDisplayName(design.name);
  return {
    nodeId: design.id,
    name,
    title: name,
    path: pathOf(state, design.id) ?? design.path,
    rootId: design.rootId,
    mediaType: null,
    kind: "design",
    gone: false,
  };
}

/** A skill as one item: its folder, by its title; its card previews its SKILL.md. */
function skillFile(skill: TreeNode, state: TreeState): HomeFile {
  const page = findSkillFile(state, skill.id);
  return {
    nodeId: skill.id,
    name: skill.name,
    title: skillTitleOf(skill, state),
    path: pathOf(state, skill.id) ?? skill.path,
    rootId: skill.rootId,
    mediaType: null,
    kind: "skill",
    gone: false,
    ...(page ? { pageId: page.id } : {}),
  };
}

/** The nearest folder above a node (or the node) that is one item: a design or a skill. */
function itemAround(state: TreeState, node: TreeNode): TreeNode | null {
  if (isDesignNode(node, state) || isSkillNode(node, state)) return node;
  return ancestorsOf(state, node.id).find((ancestor) => isDesignNode(ancestor, state) || isSkillNode(ancestor, state)) ?? null;
}

const oneItem = (item: TreeNode, state: TreeState): HomeFile => (isDesignNode(item, state) ? designFile(item, state) : skillFile(item, state));

/** The design or skill a path sits in, for a file that is gone: its folders as the tree has them now. */
function itemAtPath(state: TreeState, path: string): TreeNode | null {
  let folder = parentPath(path);
  while (folder !== "/") {
    const node = nodeAtPath(state, folder);
    if (node && (isDesignNode(node, state) || isSkillNode(node, state))) return node;
    folder = parentPath(folder);
  }
  return null;
}

/** What Otterflo keeps at a design's top by itself, after every change to it: the page of all its artboards, and its picture. */
const KEPT_FILES: readonly string[] = ["index.html", PREVIEW_FILE];

/** Whether a change is only Otterflo keeping a design's own files current, which says nothing about who worked on it. */
function isKeptByOtterflo(state: TreeState, ref: Pick<NodeRef, "nodeId" | "name" | "path">): boolean {
  if (!KEPT_FILES.includes(ref.name.toLowerCase())) return false;
  const node = getNode(state, ref.nodeId);
  const folder = node ? (node.parentId ? getNode(state, node.parentId) : undefined) : nodeAtPath(state, parentPath(ref.path));
  return isDesignNode(folder, state);
}

/** A task's key and title, by its file: "DEV-55" and "Dates show in UTC". Null for any other file. */
export const taskOf = (name: string, path: string) => (isTaskFilePath(path) ? taskFileParts(name) : null);

/** A dotfile, or anything in a dot-folder (`/My files/.otterflo-demo`): hidden files Home never shows. */
export const isHiddenPath = (path: string) => path.split("/").some((segment) => segment.startsWith("."));

/**
 * What a change or a comment is about, as a row shows it: the file, or the design or skill it is
 * in. Null for a plain folder, for a hidden file (`isHiddenPath`), and for a node the tree doesn't
 * have that `deleted` doesn't name (it left the person's view, or went with its folder).
 */
export function homeFileOf(state: TreeState, ref: NodeRef, deleted: ReadonlySet<string> = new Set()): HomeFile | null {
  const file = fileOf(state, ref, deleted);
  return file && !isHiddenPath(file.path) ? file : null;
}

function fileOf(state: TreeState, ref: NodeRef, deleted: ReadonlySet<string>): HomeFile | null {
  const node = getNode(state, ref.nodeId);
  if (node) {
    const item = itemAround(state, node);
    if (item) return oneItem(item, state);
    if (node.kind !== "file") return null;
    const path = pathOf(state, node.id) ?? node.path;
    return {
      nodeId: node.id,
      name: node.name,
      title: taskOf(node.name, path)?.title ?? itemTitleOf(node, state),
      path,
      rootId: node.rootId,
      mediaType: node.mediaType ?? null,
      kind: isMemoryFile(node, state) ? "memory" : "file",
      gone: false,
      ...(node.name.toLowerCase() === "project.md" && node.parentId ? { iconId: node.parentId } : {}),
    };
  }
  const item = itemAtPath(state, ref.path);
  if (item) return oneItem(item, state);
  if (ref.nodeKind !== "file" || !deleted.has(ref.nodeId)) return null;
  const name = displayNameOfPath(ref.path) || ref.name;
  return {
    nodeId: ref.nodeId,
    name,
    title: taskOf(name, ref.path)?.title ?? markerTitle({ name, path: ref.path }) ?? name,
    path: ref.path,
    rootId: ref.rootId,
    mediaType: ref.mediaType,
    kind: name.toLowerCase() === "memory.md" ? "memory" : "file",
    gone: true,
  };
}

/** Otterflo's own services write as `otterflo-…` actors (the projects mover, the tasks index): nobody worked on what they changed. */
const isOtterfloActor = (userId: string | null | undefined): boolean => typeof userId === "string" && userId.startsWith("otterflo-");

// Jump back in ------------------------------------------------------------------------------

/** How many cards there is room for. */
export const CARDS = 4;

/** `recent`: someone changed it since the API's reason, or it is only there because it changed lately. */
export type CardReason = SuggestionReason | "recent";

export interface HomeCard {
  file: HomeFile;
  reason: CardReason;
  /** When it was last touched. */
  at: string;
  by: HomePerson | null;
  runId: string | null;
  /** The file's newest version, for its preview. */
  version: number | null;
  size: number | null;
}

interface Touch {
  at: string;
  by: TreeNode["updatedBy"];
}

const refOf = (node: TreeNode): NodeRef => ({ nodeId: node.id, name: node.name, path: node.path, rootId: node.rootId, mediaType: node.mediaType ?? null, nodeKind: node.kind });

/** The last change to a file, or to anything in a design or a skill; null when only Otterflo itself wrote there. */
function lastTouch(state: TreeState, file: HomeFile): Touch | null {
  let last: Touch | null = null;
  for (const id of file.kind === "design" || file.kind === "skill" ? descendantIds(state, file.nodeId) : [file.nodeId]) {
    const node = getNode(state, id);
    if (node?.kind !== "file" || isOtterfloActor(node.updatedBy.userId) || isKeptByOtterflo(state, refOf(node))) continue;
    if (!last || timeOf(node.updatedAt) > timeOf(last.at)) last = { at: node.updatedAt, by: node.updatedBy };
  }
  return last;
}

/** A page setup put there with only its title in it: nothing to pick up again until somebody writes in it. */
const isBlank = ({ version, size, updatedBy }: TreeNode) => version === 1 && (size ?? 0) < 40 && updatedBy.agent?.id === BUILT_IN_AGENT_ID;

/** What was changed last, whoever changed it: `count` things that aren't `taken`, for a card. */
function newestThings(state: TreeState, count: number, taken: ReadonlyMap<string, unknown>): HomeFile[] {
  const newest: Array<{ file: HomeFile; at: number }> = [];
  for (const node of state.nodes.values()) {
    if (node.kind !== "file" || isOtterfloActor(node.updatedBy.userId) || isBlank(node)) continue;
    const at = timeOf(node.updatedAt);
    // Most files of a large workspace are older than the newest few, and end here.
    if (newest.length === count && at <= newest[count - 1]!.at) continue;
    const file = homeFileOf(state, refOf(node));
    if (!file || file.kind === "memory" || taken.has(file.nodeId) || isKeptByOtterflo(state, refOf(node))) continue;
    const known = newest.findIndex((each) => each.file.nodeId === file.nodeId);
    if (known !== -1) {
      if (newest[known]!.at >= at) continue;
      newest.splice(known, 1);
    }
    newest.push({ file, at });
    newest.sort((a, b) => b.at - a.at);
    if (newest.length > count) newest.pop();
  }
  return newest.map(({ file }) => file);
}

/**
 * Jump back in's cards, what was touched last first: the API's suggestions as the tree has their files
 * now, one for each thing, and while there is room what changed last in the workspace. What is gone or
 * hidden isn't among them, and neither is a memory file: what Otterflo remembers is the Guide's, not a
 * document to pick up again.
 */
export function homeCards(suggestions: readonly HomeSuggestion[], state: TreeState, me: string): HomeCard[] {
  const cards = new Map<string, HomeCard>();
  const add = (file: HomeFile | null, suggested: Pick<HomeCard, "reason" | "at" | "by" | "runId"> | null) => {
    if (!file || file.gone || file.kind === "memory" || cards.has(file.nodeId)) return;
    const touch = lastTouch(state, file);
    // "Sam commented" is old news once someone changed the file after it.
    const later = touch && (!suggested || timeOf(touch.at) > timeOf(suggested.at)) ? touch : null;
    const why = later ? { reason: later.by.userId === me && !later.by.agent ? ("edited" as const) : ("recent" as const), at: later.at, by: later.by, runId: null } : suggested;
    if (!why) return;
    // A skill's card previews its SKILL.md.
    const node = getNode(state, file.pageId ?? file.nodeId);
    cards.set(file.nodeId, { ...why, file, version: node?.version ?? null, size: node?.size ?? null });
  };
  for (const suggestion of suggestions) add(homeFileOf(state, suggestion), suggestion);
  if (cards.size < CARDS) for (const file of newestThings(state, CARDS - cards.size, cards)) add(file, null);
  return [...cards.values()].sort((a, b) => timeOf(b.at) - timeOf(a.at)).slice(0, CARDS);
}

/**
 * What the ask box's "Pick up where I left off in …" may name, newest first: Jump back in's
 * suggestions as items (a design's or a skill's file as the design or the skill), each once, by
 * its title: a skill's, a project.md's project, a page's first heading's stand-in (its name without
 * `.md`). Never a memory file (what Otterflo remembers isn't a document to pick up), a hidden
 * file, or one that's gone. Before the tree loads, the API's own files by their paths.
 */
export function askDocuments(suggestions: readonly HomeSuggestion[], state: TreeState): Array<{ title: string; rootId: string }> {
  const out: Array<{ title: string; rootId: string }> = [];
  const seen = new Set<string>();
  for (const suggestion of suggestions) {
    if (!state.loaded) {
      if (isHiddenPath(suggestion.path) || suggestion.name.toLowerCase() === "memory.md") continue;
      out.push({ title: itemTitle(suggestion), rootId: suggestion.rootId });
      continue;
    }
    const item = homeFileOf(state, suggestion);
    if (!item || item.gone || item.kind === "memory" || seen.has(item.nodeId)) continue;
    seen.add(item.nodeId);
    out.push({ title: item.kind === "file" ? itemTitle(item) : item.title, rootId: item.rootId });
  }
  return out;
}
