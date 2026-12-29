import type { HomeChange } from "@/features/files/home/api";
import type { AgentRef, ChangeKind } from "@/lib/storage/types";
import { emptyTree, loadTree, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import type { HomeAnswer } from "../change-entries";
import type { HistoryAnswer, HistoryChange } from "../history-answer";
import { dice } from "./random-edits";

/*
 * A workspace's change log in memory, for the tests of what one line in a list is. It answers as
 * Home and as History do from the same events, by the API's own rules, so a test can ask whether
 * both pages come to the same lines.
 */

export interface By {
  userId: string;
  name: string;
  agent: AgentRef | null;
  runId: string | null;
  device: string | null;
}

const person = (userId: string, name: string, more: Partial<By> = {}): By => ({ userId, name, agent: null, runId: null, device: null, ...more });

export const alex = person("u_alex", "Alex Morgan");
export const riley = person("u_riley", "Riley Moore");
export const sam = person("u_sam", "Sam Taylor");
/** What Otterflo writes by itself. */
export const mover = person("otterflo-projects-mover", "Otterflo");
/** An agent in a run, for someone. */
export const runOf = (runId: string, whom: By = alex): By => ({ ...whom, agent: { id: "otterflo", name: "Otterflo" }, runId });

interface Item {
  id: string;
  parentId: string | null;
  kind: "file" | "folder";
  name: string;
  version: number | null;
  mediaType: string | null;
  /** The number of the event that deleted it, alone or with its folder. */
  deleted: number | null;
}

const TYPES: Record<string, string> = { md: "text/markdown; charset=utf-8", csv: "text/csv", png: "image/png", html: "text/html", json: "application/json" };
const isHidden = (path: string) => path.split("/").some((segment) => segment.startsWith("."));

export class FakeLog {
  /** The oldest first. */
  readonly events: HomeChange[] = [];
  readonly items = new Map<string, Item>();
  /** Team folders this reader can't open. */
  readonly closed = new Set<string>();
  now: number;

  constructor(start = "2026-12-26T15:00:00.000Z") {
    this.now = Date.parse(start);
    this.root("Marketing");
  }

  /** Time goes by. */
  later(minutes: number): this {
    this.now += minutes * 60_000;
    return this;
  }

  at(iso: string): this {
    this.now = Date.parse(iso);
    return this;
  }

  /** A team folder. Nobody made it in this log. */
  root(name: string): this {
    this.items.set(name, { id: name, parentId: null, kind: "folder", name, version: null, mediaType: null, deleted: null });
    return this;
  }

  /** A file that was there before the log begins. */
  had(id: string, folder: string, name: string, version = 1): this {
    this.items.set(id, { id, parentId: folder, kind: "file", name, version, mediaType: TYPES[name.split(".").pop()!] ?? null, deleted: null });
    return this;
  }

  hadFolder(id: string, folder: string, name = id): this {
    this.items.set(id, { id, parentId: folder, kind: "folder", name, version: null, mediaType: null, deleted: null });
    return this;
  }

  make(by: By, id: string, folder: string, name: string): this {
    this.had(id, folder, name);
    return this.#write("create", id, by);
  }

  makeFolder(by: By, id: string, folder: string, name = id): this {
    this.hadFolder(id, folder, name);
    return this.#write("create", id, by);
  }

  save(by: By, id: string): this {
    this.items.get(id)!.version! += 1;
    return this.#write("update", id, by);
  }

  /** An older version, put back as a new one. */
  goBack(by: By, id: string): this {
    this.items.get(id)!.version! += 1;
    return this.#write("restore", id, by);
  }

  rename(by: By, id: string, name: string): this {
    this.items.get(id)!.name = name;
    return this.#write("rename", id, by);
  }

  move(by: By, id: string, folder: string): this {
    const from = this.rootOf(id);
    this.items.get(id)!.parentId = folder;
    return this.#write("move", id, by, from);
  }

  remove(by: By, id: string): this {
    this.#write("delete", id, by);
    for (const item of [this.items.get(id)!, ...this.#inside(id)]) item.deleted ??= this.events.length;
    return this;
  }

  /** Brings a deleted thing back, with what went with it. */
  bringBack(by: By, id: string): this {
    const { deleted } = this.items.get(id)!;
    for (const item of [this.items.get(id)!, ...this.#inside(id)]) if (item.deleted === deleted) item.deleted = null;
    return this.#write("restore", id, by);
  }

  rootOf(id: string): string {
    const { parentId } = this.items.get(id)!;
    return parentId === null ? id : this.rootOf(parentId);
  }

  pathOf(id: string): string {
    const { parentId, name } = this.items.get(id)!;
    return `${parentId === null ? "" : this.pathOf(parentId)}/${name}`;
  }

  #inside(id: string): Item[] {
    return [...this.items.values()].filter((item) => item.parentId === id).flatMap((item) => [item, ...this.#inside(item.id)]);
  }

  #write(kind: ChangeKind, id: string, by: By, fromRootId: string | null = null): this {
    const item = this.items.get(id)!;
    const at = new Date(this.now).toISOString();
    this.events.push({
      seq: this.events.length + 1,
      nodeId: id,
      rootId: this.rootOf(id),
      fromRootId,
      parentId: item.parentId,
      kind,
      nodeKind: item.kind,
      name: item.name,
      path: this.pathOf(id),
      version: item.kind === "file" ? item.version : null,
      size: item.kind === "file" ? 100 : null,
      mediaType: item.mediaType,
      by: { ...by },
      at,
    });
    return this;
  }

  // What the reader has now --------------------------------------------------------------------

  #isOpen(id: string): boolean {
    let item = this.items.get(id);
    while (item && item.deleted === null) {
      if (item.parentId === null) return !this.closed.has(item.id);
      item = this.items.get(item.parentId);
    }
    return false;
  }

  tree(): TreeState {
    const nodes = [...this.items.values()].filter(({ id }) => this.#isOpen(id)).map(
      (item): TreeNode => ({
        id: item.id,
        parentId: item.parentId,
        rootId: this.rootOf(item.id),
        kind: item.kind,
        name: item.name,
        path: this.pathOf(item.id),
        version: item.version,
        size: item.kind === "file" ? 100 : null,
        mediaType: item.mediaType,
        updatedAt: "2026-12-26T09:00:00.000Z",
        updatedBy: { userId: alex.userId, name: alex.name, agent: null },
      }),
    );
    return loadTree(emptyTree, { full: true, cursor: String(this.events.length), removed: [], nodes });
  }

  // What the API answers -----------------------------------------------------------------------

  readonly #newestFirst = () => [...this.events].reverse();

  /** `GET …/files-home?include=own`: the log's lines since `after`, one for each save. */
  home({ after = 0 }: { after?: number } = {}): HomeAnswer {
    const newest = new Map<string, HomeChange>();
    for (const event of this.#newestFirst()) if (!newest.has(event.nodeId)) newest.set(event.nodeId, event);
    const isOpenRoot = (id: string) => !this.closed.has(id);
    const changes = this.#newestFirst().filter((event) => {
      const last = newest.get(event.nodeId)!;
      return event.seq > after && isOpenRoot(event.rootId) && isOpenRoot(last.rootId) && !isHidden(last.path) && event.parentId !== null;
    });
    return { since: null, changes, runs: [], repoChanges: [] };
  }

  /** `GET …/history`, in pages of `limit`: saves of one file that follow each other are one change. */
  history({ limit = Infinity }: { limit?: number } = {}): HistoryAnswer[] {
    const lines = this.#newestFirst();
    const joined: Array<{ newest: HomeChange; oldest: HomeChange }> = [];
    const above = new Map<string, { newest: HomeChange; oldest: HomeChange }>();
    for (const line of lines) {
      const change = above.get(line.nodeId);
      if (change && this.#joins(change.oldest, line)) change.oldest = line;
      else {
        const next = { newest: line, oldest: line };
        above.set(line.nodeId, next);
        joined.push(next);
      }
    }
    const told = joined.flatMap((change) => this.#tell(change) ?? []);
    const pages: HistoryAnswer[] = [];
    do {
      const start = pages.length * limit || 0;
      pages.push({ since: null, changes: told.slice(start, start + limit), runs: [], repoChanges: [], routineChanges: [], nextCursor: start + limit < told.length ? `after ${start + limit}` : null });
    } while (pages[pages.length - 1]!.nextCursor);
    return pages;
  }

  #joins(newer: HomeChange, older: HomeChange): boolean {
    return (
      newer.kind === "update" &&
      (older.kind === "update" || older.kind === "create") &&
      newer.rootId === older.rootId &&
      newer.by.userId === older.by.userId &&
      (newer.by.agent?.id ?? null) === (older.by.agent?.id ?? null) &&
      newer.by.runId === older.by.runId &&
      newer.by.device === older.by.device &&
      Math.abs(Date.parse(newer.at) - Date.parse(older.at)) <= 30 * 60_000
    );
  }

  /** What the reader is told of a change, from what they can open now. */
  #tell({ newest, oldest }: { newest: HomeChange; oldest: HomeChange }): HistoryChange | null {
    const lines = this.events.filter(({ nodeId }) => nodeId === newest.nodeId);
    const last = lines[lines.length - 1]!;
    const line = lines.filter(({ seq }) => seq < oldest.seq).pop() ?? null;
    if (this.closed.has(newest.rootId) || newest.parentId === null || isHidden(newest.path)) return null;
    const open = (id: string | null) => (id !== null && this.#isOpen(id) && !isHidden(this.pathOf(id)) ? this.items.get(id)! : null);
    const node = open(newest.nodeId);
    const deletedFrom = !node && last.kind === "delete" && !this.closed.has(last.rootId) && !isHidden(last.path) ? open(last.parentId) : null;
    if (!node && !deletedFrom) return null;
    const folder = open(newest.parentId);
    if (newest.kind === "move" && !folder) return null;
    const isNewPlace = newest.kind === "rename" || newest.kind === "move";
    const oldFolder = isNewPlace && line && !this.closed.has(line.rootId) && !(newest.fromRootId && this.closed.has(newest.fromRootId)) && !isHidden(line.path) ? open(line.parentId) : null;
    const at = folder ?? node ?? deletedFrom!;
    const name = folder ? newest.name : node ? node.name : last.name;
    const isSaved = newest.nodeKind === "file" && ["create", "update", "restore"].includes(newest.kind);
    const cameBack = newest.kind === "restore" && line?.kind === "delete";
    return {
      id: String(newest.seq),
      firstId: String(oldest.seq),
      nodeId: newest.nodeId,
      rootId: this.rootOf(at.id),
      parentId: folder?.id ?? null,
      nodeKind: newest.nodeKind,
      name,
      path: folder ? `${this.pathOf(folder.id)}/${name}` : node ? this.pathOf(node.id) : `${this.pathOf(deletedFrom!.id)}/${name}`,
      mediaType: newest.mediaType,
      kind: oldest.kind === "create" ? "create" : newest.kind,
      fromVersion: !isSaved ? null : cameBack ? newest.version : oldest.kind === "create" || (oldest.version ?? 0) < 2 ? null : oldest.version! - 1,
      version: isSaved ? newest.version : null,
      before: oldFolder ? { name: line!.name, path: `${this.pathOf(oldFolder.id)}/${line!.name}`, parentId: oldFolder.id } : null,
      gone: !node,
      by: newest.by,
      startedAt: oldest.at,
      at: newest.at,
    };
  }
}

/** People and agents do all kinds of things for two days. */
export function randomLog(seed: number): FakeLog {
  const { number, chance, pick } = dice(seed);
  const log = new FakeLog("2026-12-25T20:00:00.000Z").root("Sales").root("Finance");
  log.closed.add("Finance");
  const folders = ["Marketing", "Sales", "Finance"];
  const files: string[] = [];
  const actors: By[] = [alex, riley, sam, mover, runOf("r1"), runOf("r1"), runOf("r2", riley), { ...riley, device: "Riley's Mac" }];
  const alive = (ids: string[]) => ids.filter((id) => {
    for (let item = log.items.get(id); item; item = item.parentId ? log.items.get(item.parentId) : undefined) if (item.deleted !== null) return false;
    return true;
  });
  const names = ["plan.md", "notes.md", "bugs.csv", "logo.png", "design.json", "index.html", "SKILL.md", "MEMORY.md", ".env", "draft.md"];
  const isTaken = (folder: string, name: string) => [...log.items.values()].some((item) => item.parentId === folder && item.deleted === null && item.name.toLowerCase() === name.toLowerCase());
  for (let step = 0; step < 60; step += 1) {
    if (chance(0.5)) log.later(chance(0.15) ? 35 + number(300) : number(12));
    const by = pick(actors);
    const [folder, file] = [pick(alive(folders)), alive(files).length > 0 ? pick(alive(files)) : null];
    const what = number(12);
    if (what < 3 || !file) {
      const name = pick(names);
      if (isTaken(folder, name)) continue;
      const id = `f${step}`;
      files.push(id);
      log.make(by, id, folder, name);
    } else if (what < 8) log.save(by, file);
    else if (what === 8) {
      const id = chance(0.5) ? file : pick(alive(folders).filter((each) => !["Marketing", "Sales", "Finance"].includes(each)).concat(file));
      const name = `${log.items.get(id)!.kind === "folder" ? "Folder" : "Renamed"} ${step}${log.items.get(id)!.kind === "file" ? ".md" : ""}`;
      log.rename(by, id, name);
    } else if (what === 9) {
      if (chance(0.5)) {
        folders.push(`d${step}`);
        log.makeFolder(by, `d${step}`, folder, `Folder ${step}`);
      } else if (!isTaken(folder, log.items.get(file)!.name)) log.move(by, file, folder);
    } else if (what === 10) {
      const gone = [...log.items.values()].filter(({ id, deleted }) => deleted !== null && log.events[deleted - 1]!.nodeId === id && alive([log.items.get(id)!.parentId!]).length > 0 && !isTaken(log.items.get(id)!.parentId!, log.items.get(id)!.name));
      if (gone.length > 0 && chance(0.7)) log.bringBack(by, pick(gone).id);
      else log.goBack(by, file);
    } else log.remove(by, chance(0.8) ? file : pick(alive(folders).filter((each) => !["Marketing", "Sales", "Finance"].includes(each)).concat(file)));
  }
  return log;
}
