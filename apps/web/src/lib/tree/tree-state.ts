import type { FeedEvent, StorageNode, TreeResponse } from "@/lib/storage/types";

/**
 * The file tree as the client knows it: built from `GET /v1/tree`, then kept current by
 * change events. States are immutable; every change returns a new state, so React can
 * compare snapshots by identity. Paths are computed here from `parentId`, because a
 * rename of a folder changes the path of everything inside it without an event for each.
 */

export type TreeNode = StorageNode;

export interface TreeState {
  readonly nodes: ReadonlyMap<string, TreeNode>;
  /** Child ids by parent id; `null` holds the share roots (team folders). */
  readonly children: ReadonlyMap<string | null, ReadonlySet<string>>;
  /** The last change the tree includes (`seq` as a string), for `since`. */
  readonly cursor: string | null;
  /** Whether a full tree has been loaded. */
  readonly loaded: boolean;
}

export const emptyTree: TreeState = Object.freeze({
  nodes: new Map(),
  children: new Map(),
  cursor: null,
  loaded: false,
});

/** Applies `GET /v1/tree`: a full tree replaces everything, a delta merges. */
export function loadTree(state: TreeState, response: TreeResponse): TreeState {
  if (response.full) {
    const draft = new Draft(emptyTree);
    for (const node of response.nodes) draft.upsert(node);
    return draft.finish(response.cursor, true);
  }
  const draft = new Draft(state);
  for (const node of response.nodes) draft.upsert(node);
  for (const id of response.removed) draft.remove(id);
  return draft.finish(laterCursor(state.cursor, response.cursor), state.loaded);
}

/** Applies change events in order. Events the tree already includes are skipped. */
export function applyEvents(state: TreeState, events: readonly FeedEvent[]): TreeState {
  let cursor = state.cursor;
  let draft: Draft | null = null;
  for (const event of events) {
    if (!isAfter(event.seq, cursor)) continue;
    draft ??= new Draft(state);
    draft.apply(event);
    cursor = String(event.seq);
  }
  return draft ? draft.finish(cursor, state.loaded) : state;
}

export function applyEvent(state: TreeState, event: FeedEvent): TreeState {
  return applyEvents(state, [event]);
}

/**
 * Whether a move takes the node, and everything in it, out of this tree's view: the feed sent it
 * without where it went (`name` null), or it joined a share root this tree doesn't have.
 */
export function leavesView(nodes: ReadonlyMap<string, TreeNode>, event: FeedEvent): boolean {
  if (event.kind !== "move") return false;
  if (event.name === null || event.path === null) return true;
  if (event.parentId === null) return event.nodeId !== event.rootId;
  return nodes.get(event.rootId)?.parentId !== null;
}

/**
 * Whether an event brings in nodes this tree doesn't have and the event doesn't name: a move out
 * of a share root it can't list, or a deleted folder that came back with everything in it (the only
 * `restore` of a folder). Load what changed since the cursor before the event.
 */
export function comesIntoView(state: TreeState, event: FeedEvent): boolean {
  if (event.kind === "restore") return event.nodeKind === "folder";
  if (event.kind !== "move" || leavesView(state.nodes, event)) return false;
  if (!state.nodes.has(event.nodeId)) return true;
  const from = event.fromRootId;
  return Boolean(from && from !== event.rootId && state.nodes.get(from)?.parentId !== null);
}

/**
 * Whether a `restore` brought back something that was deleted. The other kind, a rewind, gives a
 * file a newer version than this tree has.
 */
export function cameBack(state: TreeState, event: FeedEvent): boolean {
  if (event.kind !== "restore") return false;
  const known = state.nodes.get(event.nodeId)?.version ?? null;
  return event.nodeKind === "folder" || known === null || known === event.version;
}

/** Whether `seq` comes after `cursor`. Cursors are sequence numbers as strings. */
export function isAfter(seq: number, cursor: string | null): boolean {
  return cursor === null || seq > Number(cursor);
}

export function laterCursor(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return Number(b) > Number(a) ? b : a;
}

// Reading the tree ----------------------------------------------------------------------

export function getNode(state: TreeState, id: string): TreeNode | undefined {
  return state.nodes.get(id);
}

/**
 * Where Work's folders sit (contracts/side-panel.md): a team's Projects folder first, then a
 * Tasks folder (a team's or a project's), then other folders, then files. Either case on disk.
 */
function rankOf(node: TreeNode): number {
  if (node.kind !== "folder") return 3;
  const name = node.name.toLowerCase();
  if (node.parentId !== null && node.parentId === node.rootId && name === "projects") return 0;
  if (node.parentId !== null && name === "tasks") return 1;
  return 2;
}

/** Work's folders first (Projects, then Tasks), other folders, then files; each by name as people sort (numbers in order, case-insensitive). */
export function compareNodes(a: TreeNode, b: TreeNode): number {
  const byRank = rankOf(a) - rankOf(b);
  if (byRank !== 0) return byRank;
  return collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const childrenCache = new WeakMap<TreeState, Map<string | null, TreeNode[]>>();

/** A folder's children, sorted. `null` gives the share roots. */
export function childrenOf(state: TreeState, parentId: string | null): TreeNode[] {
  let cache = childrenCache.get(state);
  if (!cache) {
    cache = new Map();
    childrenCache.set(state, cache);
  }
  let list = cache.get(parentId);
  if (!list) {
    const ids = state.children.get(parentId);
    list = ids ? [...ids].flatMap((id) => state.nodes.get(id) ?? []).sort(compareNodes) : [];
    cache.set(parentId, list);
  }
  return list;
}

/** The team folders: share roots, sorted. */
export function shareRoots(state: TreeState): TreeNode[] {
  return childrenOf(state, null);
}

const pathCache = new WeakMap<TreeState, Map<string, string | null>>();

/**
 * A node's path, such as `/Marketing/plan.md`, built from the names of its ancestors. A node
 * whose ancestors aren't visible (the token can't list them) keeps the server's path.
 */
export function pathOf(state: TreeState, id: string): string | null {
  let cache = pathCache.get(state);
  if (!cache) {
    cache = new Map();
    pathCache.set(state, cache);
  }
  return computePath(state, id, cache, 0);
}

function computePath(state: TreeState, id: string, cache: Map<string, string | null>, depth: number): string | null {
  const cached = cache.get(id);
  if (cached !== undefined) return cached;
  const node = state.nodes.get(id);
  if (!node) return null;
  let path: string;
  if (node.parentId === null) {
    path = `/${node.name}`;
  } else {
    const parentPath = depth < 512 ? computePath(state, node.parentId, cache, depth + 1) : null;
    path = parentPath === null ? node.path : `${parentPath}/${node.name}`;
  }
  cache.set(id, path);
  return path;
}

/** Ancestors from the share root down, not including the node itself. */
export function ancestorsOf(state: TreeState, id: string): TreeNode[] {
  const chain: TreeNode[] = [];
  const seen = new Set<string>([id]);
  let parentId = state.nodes.get(id)?.parentId ?? null;
  while (parentId !== null && !seen.has(parentId)) {
    const parent = state.nodes.get(parentId);
    if (!parent) break;
    chain.unshift(parent);
    seen.add(parentId);
    parentId = parent.parentId;
  }
  return chain;
}

/** Every node inside a folder, at any depth. */
export function descendantIds(state: TreeState, id: string): string[] {
  const out: string[] = [];
  const stack = [...(state.children.get(id) ?? [])];
  const seen = new Set<string>([id]);
  while (stack.length) {
    const next = stack.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    out.push(next);
    for (const child of state.children.get(next) ?? []) stack.push(child);
  }
  return out;
}

/** Names are unique within a folder, compared case-insensitively. */
const nameKey = (name: string) => name.normalize("NFC").toLowerCase();

export function sameName(a: string, b: string): boolean {
  return nameKey(a) === nameKey(b);
}

const namesCache = new WeakMap<TreeState, Map<string | null, Map<string, TreeNode>>>();

/** The child of a folder with this name, if any (case-insensitive, like the server). A folder is read once: Home and History ask for every change in it. */
export function findChild(state: TreeState, parentId: string | null, name: string): TreeNode | undefined {
  let cache = namesCache.get(state);
  if (!cache) {
    cache = new Map();
    namesCache.set(state, cache);
  }
  let byName = cache.get(parentId);
  if (!byName) {
    byName = new Map();
    for (const id of state.children.get(parentId) ?? []) {
      const node = state.nodes.get(id);
      if (node && !byName.has(nameKey(node.name))) byName.set(nameKey(node.name), node);
    }
    cache.set(parentId, byName);
  }
  return byName.get(nameKey(name));
}

/** A private root's id: a version-8 UUID (contracts/access-token.md, "Private roots"). */
const PRIVATE_ROOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The person's own root by its other name, for a path's first name: "Private" since 2026-12-08,
 * "My files" before. Paths written with either find it, as the storage service's do.
 */
function privateRootByAlias(state: TreeState, name: string): TreeNode | undefined {
  const alias = sameName(name, "My files") ? "Private" : sameName(name, "Private") ? "My files" : null;
  if (!alias) return undefined;
  const root = findChild(state, null, alias);
  return root && PRIVATE_ROOT_ID.test(root.id) ? root : undefined;
}

/**
 * An item others shared with the person, by the name it has for them (contracts/person-shares.md).
 * The folder it is in is its owner's and isn't in this tree, so the item is found by the path the
 * server gives it.
 */
function sharedItem(state: TreeState, name: string): TreeNode | undefined {
  for (const [parentId, ids] of state.children) {
    if (parentId === null || state.nodes.has(parentId)) continue;
    for (const id of ids) {
      const node = state.nodes.get(id);
      if (node && sameName(node.path, `/Shared with you/${name}`)) return node;
    }
  }
  return undefined;
}

/**
 * The node at a path such as `/Marketing/plan.md` (`/My files/…` finds the person's own root, now
 * "Private", and `/Shared with you/…` what others shared with them).
 */
export function nodeAtPath(state: TreeState, path: string): TreeNode | undefined {
  const [first, ...names] = path.split("/").filter(Boolean);
  if (first === undefined) return undefined;
  let node = findChild(state, null, first) ?? privateRootByAlias(state, first);
  if (!node && names.length && sameName(first, "Shared with you")) node = sharedItem(state, names.shift()!);
  for (const name of names) {
    if (!node) return undefined;
    node = findChild(state, node.id, name);
  }
  return node;
}

export interface FileEntry {
  node: TreeNode;
  path: string;
}

const filesCache = new WeakMap<TreeState, FileEntry[]>();

/** Every file with its path, sorted by path. For search and @-mentions. */
export function listFiles(state: TreeState): FileEntry[] {
  let files = filesCache.get(state);
  if (!files) {
    files = [];
    for (const node of state.nodes.values()) {
      if (node.kind !== "file") continue;
      files.push({ node, path: pathOf(state, node.id) ?? node.path });
    }
    files.sort((a, b) => collator.compare(a.path, b.path));
    filesCache.set(state, files);
  }
  return files;
}

// Writing -------------------------------------------------------------------------------

/** Copy-on-write builder for one batch of changes. */
class Draft {
  readonly nodes: Map<string, TreeNode>;
  readonly children: Map<string | null, ReadonlySet<string>>;
  readonly #copied = new Set<string | null>();

  constructor(state: TreeState) {
    this.nodes = new Map(state.nodes);
    this.children = new Map(state.children);
  }

  upsert(node: TreeNode): void {
    const previous = this.nodes.get(node.id);
    if (previous && previous.parentId !== node.parentId) this.#childSet(previous.parentId).delete(node.id);
    this.nodes.set(node.id, node);
    this.#childSet(node.parentId).add(node.id);
  }

  remove(id: string): void {
    const node = this.nodes.get(id);
    if (!node) return;
    const doomed = [id];
    for (let i = 0; i < doomed.length; i++) {
      for (const child of this.children.get(doomed[i]!) ?? []) doomed.push(child);
    }
    for (const doomedId of doomed) {
      this.nodes.delete(doomedId);
      this.children.delete(doomedId);
      this.#copied.delete(doomedId);
    }
    this.#childSet(node.parentId).delete(id);
  }

  apply(event: FeedEvent): void {
    // A move out of view: the node and everything in it are gone for this client.
    if (event.kind === "delete" || leavesView(this.nodes, event) || event.name === null || event.path === null) {
      this.remove(event.nodeId);
      return;
    }
    const previous = this.nodes.get(event.nodeId);
    this.upsert(nodeFromEvent({ ...event, name: event.name, path: event.path }, previous));
    // Everything in a node that moved to another share root moved with it.
    if (previous && previous.rootId !== event.rootId) this.#reroot(event.nodeId, event.rootId);
  }

  #reroot(id: string, rootId: string): void {
    const stack = [...(this.children.get(id) ?? [])];
    const seen = new Set<string>([id]);
    while (stack.length) {
      const childId = stack.pop()!;
      if (seen.has(childId)) continue;
      seen.add(childId);
      const child = this.nodes.get(childId);
      if (child && child.rootId !== rootId) this.nodes.set(childId, { ...child, rootId });
      for (const grandchild of this.children.get(childId) ?? []) stack.push(grandchild);
    }
  }

  finish(cursor: string | null, loaded: boolean): TreeState {
    for (const [parentId, ids] of this.children) {
      if (ids.size === 0) this.children.delete(parentId);
    }
    return { nodes: this.nodes, children: this.children, cursor, loaded };
  }

  #childSet(parentId: string | null): Set<string> {
    let set = this.children.get(parentId) as Set<string> | undefined;
    if (!set || !this.#copied.has(parentId)) {
      set = new Set(set);
      this.children.set(parentId, set);
      this.#copied.add(parentId);
    }
    return set;
  }
}

/**
 * The node after an event. Events carry the size and media type (contracts/change-events.md)
 * but no hash: a content change (`create`, `update`, `restore`) clears the stale hash until the
 * next tree fetch, and the size too when the event leaves it out.
 */
function nodeFromEvent(event: FeedEvent & { name: string; path: string }, previous: TreeNode | undefined): TreeNode {
  const contentChanged = event.kind === "update" || event.kind === "restore" || event.kind === "create";
  const keptSize = contentChanged || !previous ? null : (previous.size ?? null);
  return {
    ...previous,
    id: event.nodeId,
    parentId: event.parentId,
    rootId: event.rootId,
    kind: event.nodeKind,
    name: event.name,
    path: event.path,
    version: event.nodeKind === "file" ? (event.version ?? previous?.version ?? null) : null,
    size: event.size !== undefined ? event.size : keptSize,
    contentHash: contentChanged || !previous ? null : (previous.contentHash ?? null),
    mediaType: event.mediaType !== undefined ? event.mediaType : (previous?.mediaType ?? null),
    // A deleted file that comes back was made before; the event doesn't say when.
    createdAt: previous?.createdAt ?? (event.kind === "restore" ? undefined : event.at),
    updatedAt: event.at,
    updatedBy: event.by,
  };
}
