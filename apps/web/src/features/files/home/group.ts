import { BUILT_IN_AGENT_ID } from "@/lib/agents/agents";
import { designDisplayName } from "@otterflo/design";
import type { AgentRef } from "@/lib/storage/types";
import { ancestorsOf, getNode, nodeAtPath, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { displayNameOfPath, findSkillFile, isDesignNode, isMemoryFile, isSkillNode } from "../display-name";
import { itemTitleOf, markerTitle, skillTitleOf } from "../item-titles";
import { itemTitle } from "@/features/home/words";
import type { FilesHome, HomeChange, HomeComment, HomePerson, HomeRun, HomeSuggestion, SuggestionReason } from "./api";

/*
 * Since you were here, as rows (contracts/product-api.md, "Files Home", "In the web app"): an
 * agent's changes one row per run, people's one row per file, three or more files one person added
 * to one folder one row, comments one row per file. Files inside a design count as the design, and
 * a skill's files as the skill. A file made and deleted since the last visit isn't shown, and nor
 * is one that left the person's view. Each shows by its title (../item-titles.ts): a skill's, a
 * project's, a memory file's place. Plain TypeScript over the tree, so each rule is tested on its own.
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
  /** What it is called on screen: a skill's title, a project.md's project, "Fernway memory" (../item-titles.ts). */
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

export type HomeActor =
  | { kind: "person"; userId: string | null; name: string }
  | { kind: "agent"; agent: AgentRef; userId: string | null; name: string };

export type HomeVerb = "changed" | "edited" | "added" | "renamed" | "moved" | "deleted" | "commented";

export interface HomeRow {
  key: string;
  /** Who did it: the newest of them on a file's row. */
  actor: HomeActor;
  /** Other people who changed the same file. */
  others: HomeActor[];
  verb: HomeVerb;
  files: HomeFile[];
  /** The newest change in the row. */
  at: string;
  /** An agent's row: its run, when the change named one. */
  run: HomeRun | null;
  /** A comment's row: the newest comment, and how many there are. */
  comment: { body: string; count: number } | null;
}

/** "Everyone", "People" or "Agents". */
export type HomeWho = "everyone" | "people" | "agents";

/** Three or more files one person added to one folder read as one row. */
export const BULK_ADD = 3;

interface NodeRef {
  nodeId: string;
  name: string;
  path: string;
  rootId: string;
  mediaType: string | null;
  nodeKind: "file" | "folder";
}

const parentPath = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const newer = (a: string, b: string) => (Date.parse(a) >= Date.parse(b) ? a : b);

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
    return {
      nodeId: node.id,
      name: node.name,
      title: itemTitleOf(node, state),
      path: pathOf(state, node.id) ?? node.path,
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
    title: markerTitle({ name, path: ref.path }) ?? name,
    path: ref.path,
    rootId: ref.rootId,
    mediaType: ref.mediaType,
    kind: name.toLowerCase() === "memory.md" ? "memory" : "file",
    gone: true,
  };
}

/**
 * Otterflo's own services write as `otterflo-…` actors (the projects mover, the tasks index), not
 * people: their changes are Otterflo's, an agent's, with its sparkle.
 */
export const isOtterfloActor = (userId: string | null | undefined): boolean => typeof userId === "string" && userId.startsWith("otterflo-");

const agentOf = (change: HomeChange): HomeActor =>
  change.by.agent
    ? { kind: "agent", agent: change.by.agent, userId: change.by.userId, name: change.by.name }
    : isOtterfloActor(change.by.userId)
      ? { kind: "agent", agent: { id: BUILT_IN_AGENT_ID, name: "Otterflo" }, userId: change.by.userId, name: "Otterflo" }
      : { kind: "person", userId: change.by.userId, name: change.by.name };

interface AgentGroup {
  key: string;
  actor: HomeActor;
  runId: string | null;
  at: string;
  files: Map<string, HomeFile>;
  created: Set<string>;
}

interface FileGroup {
  file: HomeFile;
  people: Map<string, HomeActor>;
  kinds: Set<HomeChange["kind"]>;
  created: boolean;
  at: string;
}

/** What people did to a file since the last visit, in one word. */
function fileVerb(group: FileGroup): HomeVerb {
  if (group.file.gone) return "deleted";
  if (group.created) return "added";
  const kinds = [...group.kinds];
  if (kinds.every((kind) => kind === "rename")) return "renamed";
  if (kinds.every((kind) => kind === "move" || kind === "rename")) return "moved";
  return "edited";
}

/** The rows of Since you were here, newest first. */
export function homeRows(home: Pick<FilesHome, "changes" | "runs" | "comments">, state: TreeState): HomeRow[] {
  const runs = new Map(home.runs.map((run) => [run.id, run]));
  const deleted = new Set(home.changes.filter((change) => change.kind === "delete").map((change) => change.nodeId));
  const agents = new Map<string, AgentGroup>();
  const files = new Map<string, FileGroup>();

  // Newest first, so the first change seen of anything is its newest.
  for (const change of home.changes) {
    const file = homeFileOf(state, change, deleted);
    if (!file) continue;
    const createdHere = change.kind === "create" && change.nodeId === file.nodeId;
    if (change.by.agent || isOtterfloActor(change.by.userId)) {
      const key = change.by.runId ? `run:${change.by.runId}` : `agent:${change.by.agent?.id ?? BUILT_IN_AGENT_ID}:${change.by.userId}`;
      let group = agents.get(key);
      if (!group) {
        group = { key, actor: agentOf(change), runId: change.by.runId, at: change.at, files: new Map(), created: new Set() };
        agents.set(key, group);
      }
      group.at = newer(group.at, change.at);
      if (!group.files.has(file.nodeId)) group.files.set(file.nodeId, file);
      if (createdHere) group.created.add(file.nodeId);
      continue;
    }
    let group = files.get(file.nodeId);
    if (!group) {
      group = { file, people: new Map(), kinds: new Set(), created: false, at: change.at };
      files.set(file.nodeId, group);
    }
    group.at = newer(group.at, change.at);
    if (!group.people.has(change.by.userId)) group.people.set(change.by.userId, agentOf(change));
    group.kinds.add(change.kind);
    if (createdHere) group.created = true;
  }

  const rows: HomeRow[] = [];
  for (const group of agents.values()) {
    // A file the run made and then deleted was never there for anyone.
    const shown = [...group.files.values()].filter((file) => !(file.gone && group.created.has(file.nodeId)));
    if (!shown.length) continue;
    rows.push({ key: group.key, actor: group.actor, others: [], verb: "changed", files: shown, at: group.at, run: group.runId ? (runs.get(group.runId) ?? null) : null, comment: null });
  }

  // People's rows, one per file; a file made and deleted since the last visit isn't shown.
  const people: HomeRow[] = [];
  for (const group of files.values()) {
    if (group.file.gone && group.created) continue;
    const [actor, ...others] = [...group.people.values()];
    people.push({ key: `file:${group.file.nodeId}`, actor: actor!, others, verb: fileVerb(group), files: [group.file], at: group.at, run: null, comment: null });
  }
  // Three or more files one person added to one folder: one row.
  const bulk = new Map<string, HomeRow[]>();
  for (const row of people) {
    if (row.verb !== "added" || row.others.length) continue;
    const key = `${row.actor.userId}|${parentPath(row.files[0]!.path)}`;
    bulk.set(key, [...(bulk.get(key) ?? []), row]);
  }
  const merged = new Set<HomeRow>();
  for (const [key, added] of bulk) {
    if (added.length < BULK_ADD) continue;
    for (const row of added) merged.add(row);
    rows.push({
      key: `added:${key}`,
      actor: added[0]!.actor,
      others: [],
      verb: "added",
      files: added.flatMap((row) => row.files),
      at: added.map((row) => row.at).reduce(newer),
      run: null,
      comment: null,
    });
  }
  rows.push(...people.filter((row) => !merged.has(row)));

  rows.push(...commentRows(home.comments, state));
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.key.localeCompare(b.key));
}

/** One row per file commented on, with its newest comment. */
function commentRows(comments: readonly HomeComment[], state: TreeState): HomeRow[] {
  const byFile = new Map<string, HomeRow>();
  for (const comment of comments) {
    const file = homeFileOf(state, comment);
    if (!file) continue;
    const row = byFile.get(file.nodeId);
    if (row) {
      row.comment!.count += 1;
      continue;
    }
    const actor: HomeActor = comment.agent
      ? { kind: "agent", agent: comment.agent, userId: comment.author.userId, name: comment.author.name }
      : { kind: "person", userId: comment.author.userId, name: comment.author.name };
    byFile.set(file.nodeId, { key: `comment:${file.nodeId}`, actor, others: [], verb: "commented", files: [file], at: comment.at, run: null, comment: { body: comment.body, count: 1 } });
  }
  return [...byFile.values()];
}

/** The rows for "Everyone", "People" or "Agents". */
export function filterRows(rows: readonly HomeRow[], who: HomeWho): HomeRow[] {
  if (who === "everyone") return [...rows];
  return rows.filter((row) => (who === "agents" ? row.actor.kind === "agent" : row.actor.kind === "person"));
}

// Jump back in ------------------------------------------------------------------------------

/** "recent": no reason from the API; one of the newest files someone else changed, to fill the row. */
export type CardReason = SuggestionReason | "recent";

export interface HomeCard {
  file: HomeFile;
  reason: CardReason;
  at: string;
  by: HomePerson | null;
  runId: string | null;
  /** The file's newest version, for its preview. */
  version: number | null;
  size: number | null;
}

/**
 * Jump back in's cards: the API's suggestions as the tree has their files now (a design's file as
 * the design, a skill's as the skill), one per item, then the newest files someone else changed
 * until there are `minimum`. Files the tree doesn't have are left out, and so are memory files:
 * what Otterflo remembers is the Guide's, not a document to pick up again. At most `limit`.
 */
export function homeCards(suggestions: readonly HomeSuggestion[], state: TreeState, options: { me: string; minimum?: number; limit?: number }): HomeCard[] {
  const { minimum = 4, limit = 8 } = options;
  const cards: HomeCard[] = [];
  const seen = new Set<string>();
  const add = (file: HomeFile | null, card: Omit<HomeCard, "file" | "version" | "size">) => {
    if (!file || file.gone || file.kind === "memory" || seen.has(file.nodeId) || cards.length >= limit) return;
    seen.add(file.nodeId);
    // A skill's card previews its SKILL.md.
    const node = getNode(state, file.pageId ?? file.nodeId);
    cards.push({ ...card, file, version: node?.version ?? null, size: node?.size ?? null });
  };
  for (const suggestion of suggestions) {
    add(homeFileOf(state, suggestion), { reason: suggestion.reason, at: suggestion.at, by: suggestion.by, runId: suggestion.runId });
  }
  if (cards.length < minimum && state.loaded) {
    for (const node of newestByOthers(state, options.me, limit * 4)) {
      if (cards.length >= minimum) break;
      const file = homeFileOf(state, { nodeId: node.id, name: node.name, path: node.path, rootId: node.rootId, mediaType: node.mediaType ?? null, nodeKind: node.kind });
      add(file, { reason: "recent", at: node.updatedAt, by: { userId: node.updatedBy.userId, name: node.updatedBy.name, agent: node.updatedBy.agent ?? null }, runId: null });
    }
  }
  return cards;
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

/** The newest files someone else (or an agent) changed, newest first, at most `count`. */
function newestByOthers(state: TreeState, me: string, count: number): TreeNode[] {
  const best: TreeNode[] = [];
  for (const node of state.nodes.values()) {
    if (node.kind !== "file" || (node.updatedBy.userId === me && !node.updatedBy.agent)) continue;
    if (best.length === count && node.updatedAt <= best[best.length - 1]!.updatedAt) continue;
    best.push(node);
    best.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (best.length > count) best.pop();
  }
  return best;
}
