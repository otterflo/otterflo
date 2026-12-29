import { ApiError, networkError } from "@/lib/http/errors";
import { ConflictError } from "@/lib/storage/client";
import type { Author, CommitResult, StorageNode, Version } from "@/lib/storage/types";
import type { FilesClient } from "../undo-storage";

/*
 * A storage service in memory, for the tests of Undo: it answers as the real one does, the newer
 * one or an older one, and a test can do something of its own between any two calls, or lose one.
 */

export const alex: Author = { userId: "u_alex", name: "Alex Morgan", agent: null };
export const riley: Author = { userId: "u_riley", name: "Riley Moore", agent: null };
export const sam: Author = { userId: "u_sam", name: "Sam Taylor", agent: null };
export const agent: Author = { userId: "u_alex", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" }, runId: "run-1" };

type Call = "getNode" | "listVersions" | "getContent" | "saveContent" | "restore" | "updateNode" | "deleteNode" | "undelete" | "moveTicket";

interface Saved {
  version: Version;
  body: Uint8Array<ArrayBuffer>;
}

interface Item {
  id: string;
  name: string;
  kind: "file" | "folder";
  parentId: string | null;
  mediaType: string | null;
  saved: Saved[];
  /** The number of the change that deleted it. */
  deleted: number | null;
}

const notFound = (message = "Node not found") => new ApiError("storage", 404, "not_found", message);
const bytes = (body: string | Uint8Array<ArrayBuffer>) => (typeof body === "string" ? new TextEncoder().encode(body) : body);

function hashOf(body: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const byte of body) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return `${body.length}-${hash.toString(16)}`;
}

export class FakeFiles {
  readonly #items = new Map<string, Item>();
  #changes = 0;
  /** Who the client writes as. */
  me: Author = alex;
  /** Team folders this person can only read, and ones they can't open. */
  readonly readOnly = new Set<string>();
  readonly hidden = new Set<string>();
  /** Every call that reached the service, as "restore pricing 3". */
  readonly calls: string[] = [];
  /** Runs before each call is answered: what someone else does in the meantime. */
  before: ((call: Call, nodeId: string) => void) | null = null;
  /** "lost": it never arrives. "unanswered": it is carried out, and its answer never comes. */
  network: ((call: Call, nodeId: string) => "lost" | "unanswered" | undefined) | null = null;

  readonly newer: boolean;
  readonly client: FilesClient;

  /** `newer`: it knows a restore's base version, and brings deleted files back. */
  constructor(newer = true) {
    this.newer = newer;
    this.client = this.#makeClient();
  }

  // What people and agents do on their own ----------------------------------------------------

  folder(id: string, parentId: string | null = null, name = id): this {
    this.#items.set(id, { id, name, kind: "folder", parentId, mediaType: null, saved: [], deleted: null });
    return this;
  }

  file(id: string, body: string | Uint8Array<ArrayBuffer>, options: { by?: Author; parentId?: string; name?: string; mediaType?: string } = {}): this {
    const mediaType = options.mediaType ?? "text/markdown";
    this.#items.set(id, { id, name: options.name ?? `${id}.md`, kind: "file", parentId: options.parentId ?? "Marketing", mediaType, saved: [], deleted: null });
    this.save(id, body, options.by ?? alex);
    return this;
  }

  save(id: string, body: string | Uint8Array<ArrayBuffer>, by: Author = this.me, restoredFrom: number | null = null): Saved {
    const item = this.#items.get(id)!;
    const content = bytes(body);
    const number = (item.saved[item.saved.length - 1]?.version.version ?? 0) + 1;
    const version: Version = {
      nodeId: id,
      version: number,
      size: content.length,
      contentHash: hashOf(content),
      mediaType: item.mediaType,
      createdAt: new Date(Date.UTC(2026, 11, 26, 9, number)).toISOString(),
      createdBy: by,
      restoredFrom,
    };
    const saved = { version, body: content };
    item.saved.push(saved);
    return saved;
  }

  move(id: string, to: { name?: string; parentId?: string }): void {
    Object.assign(this.#items.get(id)!, to);
  }

  remove(id: string): void {
    this.#changes += 1;
    for (const item of this.#withContents(id)) item.deleted ??= this.#changes;
  }

  /** The newest text, or null when the file isn't there. */
  text(id: string): string | null {
    const item = this.#items.get(id);
    const newest = item?.saved[item.saved.length - 1];
    return newest && item.deleted === null ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(newest.body) : null;
  }

  /** What a version says, also of a file that was deleted. */
  textAt(id: string, version: number): string {
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(this.#version(this.#items.get(id)!, version).body);
  }

  newest(id: string): Version {
    const { saved } = this.#items.get(id)!;
    return saved[saved.length - 1]!.version;
  }

  versions(id: string): Version[] {
    return this.#items.get(id)!.saved.map(({ version }) => version);
  }

  path(id: string): string {
    const item = this.#items.get(id)!;
    return `${item.parentId ? this.path(item.parentId) : ""}/${item.name}`;
  }

  /** Everything in a folder, however deep. */
  inside(id: string): Array<{ id: string; kind: "file" | "folder"; path: string }> {
    return this.#withContents(id).slice(1).filter((item) => item.deleted === null).map((item) => ({ id: item.id, kind: item.kind, path: this.path(item.id) }));
  }

  // What the service answers ------------------------------------------------------------------

  #makeClient(): FilesClient {
    return {
      getNode: (id) => this.#answer("getNode", id, [], () => this.#node(this.#open(id))),
      listVersions: (id) => this.#answer("listVersions", id, [], () => this.versions(this.#open(id).id).reverse()),
      getContent: (id, options) =>
        this.#answer("getContent", id, [options?.version], () => {
          const saved = this.#version(this.#open(id), options?.version);
          return { blob: new Blob([saved.body]), version: saved.version.version, mediaType: saved.version.mediaType ?? null, contentHash: saved.version.contentHash };
        }),
      saveContent: async (id, body, { baseVersion }) => {
        const content = new Uint8Array(await new Blob([body as BlobPart]).arrayBuffer());
        return this.#answer("saveContent", id, [baseVersion], () => {
          const item = this.#mine(id);
          this.#refuseStale(item, baseVersion);
          return this.#commit(item, this.save(id, content, this.me));
        });
      },
      restore: (id, version, options) =>
        this.#answer("restore", id, [version], () => {
          const item = this.#mine(id);
          if (this.newer && options?.baseVersion !== undefined) this.#refuseStale(item, options.baseVersion);
          return this.#commit(item, this.save(id, this.#version(item, version).body, this.me, version));
        }),
      updateNode: (id, input) =>
        this.#answer("updateNode", id, [input.name, input.parentId], () => {
          const item = this.#mine(id);
          const parentId = input.parentId ?? item.parentId;
          const name = input.name ?? item.name;
          const parent = parentId ? this.#open(parentId) : null;
          if (parent && this.#root(parent) !== this.#root(item) && !input.moveTicket) throw new ApiError("storage", 403, "cross_root_move", "Files can't move to another folder here");
          if (this.#taken(parentId, name, id)) throw new ApiError("storage", 409, "name_taken", "That name is taken");
          Object.assign(item, { name, parentId });
          return this.#node(item);
        }),
      deleteNode: (id) => this.#answer("deleteNode", id, [], () => this.remove(this.#mine(id).id)),
      undelete: (id) =>
        this.#answer("undelete", id, [], () => {
          if (!this.newer) throw notFound("No such route");
          return this.#undelete(id);
        }),
    };
  }

  readonly moveTicket = (nodeId: string, parentId: string) => this.#answer("moveTicket", nodeId, [parentId], () => "ticket");

  async #answer<T>(call: Call, id: string, details: unknown[], act: () => T): Promise<T> {
    await Promise.resolve();
    this.before?.(call, id);
    const network = this.network?.(call, id);
    if (network === "lost") throw networkError("storage", new Error("offline"));
    this.calls.push([call, id, ...details.filter((detail) => detail !== undefined)].join(" "));
    const answer = act();
    if (network === "unanswered") throw networkError("storage", new Error("offline"));
    return answer;
  }

  #open(id: string): Item {
    const item = this.#items.get(id);
    if (!item || item.deleted !== null || this.hidden.has(this.#root(item))) throw notFound();
    return item;
  }

  #mine(id: string): Item {
    const item = this.#open(id);
    if (this.readOnly.has(this.#root(item))) throw new ApiError("storage", 403, "forbidden", "This folder is read-only for you");
    return item;
  }

  #version(item: Item, version?: number): Saved {
    const saved = version === undefined ? item.saved[item.saved.length - 1] : item.saved.find((each) => each.version.version === version);
    if (!saved) throw notFound("Version not found");
    return saved;
  }

  #refuseStale(item: Item, base: number): void {
    const newest = this.newest(item.id);
    if (newest.version !== base) throw new ConflictError("Someone saved a newer version", newest, { current: newest });
  }

  #undelete(id: string): StorageNode {
    const item = this.#items.get(id);
    if (!item || item.deleted === null || !item.parentId || this.hidden.has(this.#root(item)) || this.readOnly.has(this.#root(item))) throw notFound();
    if (this.#items.get(item.parentId)!.deleted !== null) throw new ApiError("storage", 409, "parent_gone", "The folder it was in is deleted too. Bring that folder back first.");
    const change = item.deleted;
    for (const each of this.#withContents(id)) if (each.deleted === change) each.deleted = null;
    const [stem, ending] = item.name.includes(".") ? [item.name.slice(0, item.name.lastIndexOf(".")), item.name.slice(item.name.lastIndexOf("."))] : [item.name, ""];
    for (let n = 2; this.#taken(item.parentId, item.name, id); n += 1) item.name = `${stem} ${n}${ending}`;
    return this.#node(item);
  }

  #taken(parentId: string | null, name: string, id: string): boolean {
    return [...this.#items.values()].some((item) => item.id !== id && item.parentId === parentId && item.deleted === null && item.name.toLowerCase() === name.toLowerCase());
  }

  #withContents(id: string): Item[] {
    const items = [this.#items.get(id)!];
    for (const item of items) items.push(...[...this.#items.values()].filter((each) => each.parentId === item.id));
    return items;
  }

  #root(item: Item): string {
    return item.parentId ? this.#root(this.#items.get(item.parentId)!) : item.id;
  }

  #commit(item: Item, saved: Saved): CommitResult {
    return { node: this.#node(item), version: saved.version };
  }

  #node(item: Item): StorageNode {
    const newest = item.saved[item.saved.length - 1]?.version;
    return {
      id: item.id,
      parentId: item.parentId,
      rootId: this.#root(item),
      kind: item.kind,
      name: item.name,
      path: this.path(item.id),
      size: newest?.size ?? null,
      version: newest?.version ?? null,
      mediaType: item.mediaType,
      contentHash: newest?.contentHash ?? null,
      createdAt: "2026-12-26T09:00:00.000Z",
      updatedAt: newest?.createdAt ?? "2026-12-26T09:00:00.000Z",
      updatedBy: newest?.createdBy ?? alex,
    };
  }
}
