// An in-memory stand-in for the storage service (contracts/storage-api.yaml), for the e2e
// tests and for running the API before apps/storage is up. It covers the routes
// the API calls, checks access tokens against the API's JWK Set like the real service, and
// emits change events (contracts/change-events.md). Not for production use.
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type JwkSet, verifyJwt } from '../../src/tokens/lib/jwt.js';

type Action = 'list' | 'read' | 'write';

interface Author {
  userId: string;
  name: string;
  agent: { id: string; name: string } | null;
  /** From the access token's `run` claim only (contracts/access-token.md). */
  runId: string | null;
  /** From the access token's `dev` claim only: the desktop app's device label. */
  device: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Version {
  nodeId: string;
  version: number;
  size: number;
  contentHash: string;
  mediaType: string | null;
  createdAt: string;
  createdBy: Author;
  restoredFrom: number | null;
  content: Buffer;
}

interface MockNode {
  id: string;
  workspaceId: string;
  parentId: string | null;
  rootId: string;
  kind: 'folder' | 'file';
  name: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: Author;
  deleted: boolean;
  versions: Version[];
}

interface Access {
  workspaceId: string;
  author: Author;
  roots: Record<string, Action[]>;
  /** Items of private roots shared with the person (contracts/access-token.md, "Items"). */
  items: Array<{ node: string; root: string; actions: Action[]; as: string }>;
}

/** How a token reaches a node through its items: the union of their actions, whether it is an item's own node, its path then. */
interface ItemReach {
  actions: Set<Action>;
  items: string[];
  isItem: boolean;
  path: string;
}

export interface ChangeEvent {
  seq: number;
  workspaceId: string;
  nodeId: string;
  rootId: string;
  /** On a move into another share root: the root the node left; null on every other event. */
  fromRootId: string | null;
  parentId: string | null;
  kind: 'create' | 'update' | 'rename' | 'move' | 'delete' | 'restore';
  nodeKind: 'folder' | 'file';
  name: string;
  path: string;
  version: number | null;
  size: number | null;
  mediaType: string | null;
  by: Author;
  at: string;
}

export interface MockStorageOptions {
  serviceToken: string;
  /** Where the API serves its JWK Set. Can be set after start (the API may start later). */
  jwksUrl?: string;
  /** Called for every committed change, e.g. to XADD it to Redis. */
  onEvent?: (event: ChangeEvent) => void | Promise<void>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra?: Record<string, unknown>,
    /** Fields beside `code` and `message` in `error`, such as a repo folder's `repo` and `path`. */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const now = () => new Date().toISOString();
/** The task index's and the search index's own tokens (src/tasks/services/task-storage.ts, src/search/services/search-storage.service.ts). */
const INDEX_READERS = new Set(['otterflo-tasks-index', 'otterflo-search-index']);
/** Names as the storage service compares them: NFC, case folded. */
const fold = (text: string) => text.normalize('NFC').toLowerCase();
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function checkName(name: unknown): string {
  if (typeof name !== 'string' || !name || Buffer.byteLength(name) > 255 || name.includes('/') || name.includes('\0') || name === '.' || name === '..') {
    throw new HttpError(400, 'invalid', 'Invalid name');
  }
  return name;
}

export class MockStorage {
  readonly workspaces = new Map<string, { name: string; seq: number }>();
  readonly nodes = new Map<string, MockNode>();
  /** Repo folders (contracts/github.md, "Repo mounts"): node id → `owner/name`. Writes inside are refused. */
  readonly repoFolders = new Map<string, string>();
  /**
   * Every request's access (after verification), for tests to inspect, except the API's own
   * index readers': they read in the background, at any moment.
   */
  readonly seenAccess: Access[] = [];
  /** The query of every `GET /v1/tree`, for tests to inspect: '' fetched the whole tree. */
  readonly treeQueries: string[] = [];
  /**
   * The storage key (contracts/object-storage.md, "For Settings › Otterflo Cloud"): null with
   * encryption off. A made-up file: nothing reads chunks with it here.
   */
  storageKey: { text: string; versions: Array<{ version: number; madeAt: string; current: boolean }> } | null = {
    text: '# Otterflo storage key. Keep a copy outside this server.\notterflo-storage-key 1\nnames bW9jay1uYW1lcy1zZWNyZXQ=\nkey 1 2026-11-28T10:00:00Z bW9jay1rZXktb25l\nkey 2 2026-11-28T11:00:00Z bW9jay1rZXktdHdv\n',
    versions: [
      { version: 2, madeAt: '2026-11-28T11:00:00Z', current: true },
      { version: 1, madeAt: '2026-11-28T10:00:00Z', current: false },
    ],
  };
  /** How many times the key file was exported. */
  storageKeyExports = 0;
  jwksUrl: string | undefined;
  private jwks: JwkSet = { keys: [] };
  private server: Server | null = null;

  constructor(private readonly options: MockStorageOptions) {
    this.jwksUrl = options.jwksUrl;
  }

  async start(port = 0): Promise<string> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  // --- requests ------------------------------------------------------------------------------

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://storage');
      const body = await readBody(req);
      const result = await this.route(req.method ?? 'GET', url, req, body);
      if (result === undefined) {
        res.writeHead(204).end();
      } else if (result instanceof RawResponse) {
        res.writeHead(result.status, result.headers).end(result.body);
      } else {
        const [status, payload] = result;
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
      }
    } catch (error) {
      const e = error instanceof HttpError ? error : new HttpError(500, 'internal', String(error));
      res
        .writeHead(e.status, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: { ...e.details, code: e.code, message: e.message }, ...e.extra }));
    }
  }

  private async route(method: string, url: URL, req: IncomingMessage, body: Buffer): Promise<RouteResult> {
    const path = url.pathname;
    if (method === 'GET' && path === '/health') return [200, { status: 'ok' }];

    let match: RegExpMatchArray | null;
    if (path.startsWith('/internal/')) {
      if (req.headers.authorization !== `Bearer ${this.options.serviceToken}`) {
        throw new HttpError(401, 'unauthorized', 'Bad service token');
      }
      if (method === 'POST' && path === '/internal/v1/workspaces') return this.createWorkspace(json(body));
      if (method === 'GET' && path === '/internal/v1/storage-key') {
        return [200, this.storageKey ? { encryption: 'on', versions: this.storageKey.versions } : { encryption: 'off', versions: [] }];
      }
      if (method === 'POST' && path === '/internal/v1/storage-key/export') {
        if (!this.storageKey) throw new HttpError(409, 'conflict', 'Encryption is off on this server: there is no storage key.');
        this.storageKeyExports += 1;
        return new RawResponse(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, Buffer.from(this.storageKey.text));
      }
      if ((match = path.match(/^\/internal\/v1\/workspaces\/([^/]+)\/roots$/))) {
        if (method === 'GET') return [200, { roots: this.roots(match[1]!).filter((n) => !isPrivateRoot(n.id)).map((n) => this.view(n)) }];
        if (method === 'POST') return this.createRoot(match[1]!, json(body));
      }
      if ((match = path.match(/^\/internal\/v1\/workspaces\/([^/]+)\/roots\/([^/]+)$/))) {
        if (method === 'PATCH') return this.renameRoot(match[1]!, match[2]!, json(body));
        if (method === 'DELETE') return this.archiveRoot(match[1]!, match[2]!);
      }
      if ((match = path.match(/^\/internal\/v1\/workspaces\/([^/]+)\/repo-folders\/([^/]+)$/))) {
        if (method === 'PUT') return this.markRepoFolder(match[1]!, match[2]!, json(body));
        if (method === 'DELETE') {
          this.repoFolders.delete(match[2]!);
          return undefined;
        }
      }
      throw new HttpError(404, 'not_found', 'No such route');
    }

    const access = await this.authenticate(req);
    if (method === 'GET' && path === '/v1/tree') {
      this.treeQueries.push(url.searchParams.toString());
      return this.listing(access, url.searchParams) ?? this.tree(access);
    }
    if (method === 'GET' && path === '/v1/resolve') return [200, this.viewFor(access, this.resolve(access, url.searchParams.get('path') ?? ''))];
    if (method === 'POST' && path === '/v1/nodes') return this.createNode(access, json(body));
    if (method === 'POST' && path === '/v1/files') {
      return this.createFile(access, url.searchParams.get('parentId') ?? '', url.searchParams.get('name') ?? '', body, req.headers['content-type'] ?? null);
    }
    if (method === 'POST' && (match = path.match(/^\/v1\/nodes\/([^/]+)\/undelete$/))) return this.undelete(access, match[1]!);
    if ((match = path.match(/^\/v1\/nodes\/([^/]+)(\/[a-z]+)?$/))) {
      const node = this.node(access, match[1]!, 'list');
      const sub = match[2];
      if (!sub && method === 'GET') return [200, this.viewFor(access, node)];
      if (!sub && method === 'PATCH') return this.updateNode(access, node, json(body));
      if (!sub && method === 'DELETE') return this.deleteNode(access, node);
      if (sub === '/content' && method === 'GET') return this.readContent(access, node, url.searchParams.get('version'));
      if (sub === '/content' && method === 'PUT') {
        return this.saveContent(access, node, Number(url.searchParams.get('baseVersion')), body, req.headers['content-type'] ?? null);
      }
      if (sub === '/versions' && method === 'GET') return this.versions(access, node);
      if (sub === '/restore' && method === 'POST') return this.restore(access, node, json(body));
    }
    throw new HttpError(404, 'not_found', 'No such route');
  }

  // --- auth ----------------------------------------------------------------------------------

  private async authenticate(req: IncomingMessage): Promise<Access> {
    const header = req.headers.authorization ?? '';
    const token = header.replace(/^Bearer\s+/i, '');
    if (!token) throw new HttpError(401, 'unauthorized', 'An access token is required');
    let claims: Record<string, unknown>;
    try {
      claims = await this.verify(token);
    } catch (error) {
      throw new HttpError(401, 'unauthorized', `Invalid access token: ${(error as Error).message}`);
    }
    const act = claims.act as { type?: string; id?: string; name?: string } | undefined;
    // Like the storage service: a `run` that isn't a UUID refuses the token; without an agent it is ignored.
    if (claims.run !== undefined && !(typeof claims.run === 'string' && UUID.test(claims.run))) {
      throw new HttpError(401, 'unauthorized', 'Invalid access token: unexpected claims');
    }
    // `dev`, like the storage service: a string of 1 to 64 characters without control characters.
    const dev = claims.dev;
    if (dev !== undefined && !(typeof dev === 'string' && [...dev].length >= 1 && [...dev].length <= 64 && !/\p{Cc}/u.test(dev))) {
      throw new HttpError(401, 'unauthorized', 'Invalid access token: unexpected claims');
    }
    const agent = act?.type === 'agent' && act.id && act.name ? { id: act.id, name: act.name } : null;
    const access: Access = {
      workspaceId: String(claims.ws),
      author: {
        userId: String(claims.sub),
        name: String(claims.name),
        agent,
        runId: agent && typeof claims.run === 'string' ? claims.run : null,
        device: typeof dev === 'string' ? dev : null,
      },
      roots: (claims.roots ?? {}) as Record<string, Action[]>,
      items: (Array.isArray(claims.items) ? claims.items : []).filter(
        (item): item is Access['items'][number] =>
          !!item && typeof item === 'object' && typeof item.node === 'string' && typeof item.root === 'string' && Array.isArray(item.actions) && item.actions.includes('list') && typeof item.as === 'string' && !!item.as && !item.as.includes('/'),
      ),
    };
    if (!this.workspaces.has(access.workspaceId)) throw new HttpError(404, 'not_found', 'Unknown workspace');
    if (!INDEX_READERS.has(access.author.userId)) this.seenAccess.push(access);
    return access;
  }

  private async verify(token: string, audience = 'otterflo-storage'): Promise<Record<string, unknown>> {
    const options = { issuer: 'otterflo-api', audience, leeway: 30 };
    try {
      return verifyJwt(token, this.jwks, options);
    } catch (error) {
      if (!String((error as Error).message).startsWith('Unknown kid') || !this.jwksUrl) throw error;
      const response = await fetch(this.jwksUrl);
      this.jwks = (await response.json()) as JwkSet;
      return verifyJwt(token, this.jwks, options);
    }
  }

  /** `"*"` reaches every root but private ones, which only a token naming them reaches (contracts/access-token.md, "Private roots"). */
  private can(access: Access, rootId: string, action: Action): boolean {
    return !!((access.roots['*']?.includes(action) && !isPrivateRoot(rootId)) || access.roots[rootId]?.includes(action));
  }

  private require(access: Access, node: MockNode, action: Action): void {
    if (this.can(access, node.rootId, action)) return;
    if (this.itemReach(access, node)?.actions.has(action)) return;
    throw new HttpError(403, 'forbidden', `No ${action} access to this folder`);
  }

  /**
   * How a token reaches `node` through its items, as the storage service's items.rs: the item's node
   * is live in the item's root, and `node` is it or inside it. Null when no item reaches it.
   */
  private itemReach(access: Access, node: MockNode): ItemReach | null {
    if (!access.items.length || this.isDeleted(node)) return null;
    const chain: MockNode[] = [];
    for (let n: MockNode | undefined = node; n; n = n.parentId ? this.nodes.get(n.parentId) : undefined) chain.push(n);
    const reach: ItemReach = { actions: new Set(), items: [], isItem: false, path: '' };
    for (let i = 0; i < chain.length; i++) {
      const at = chain[i]!;
      for (const item of access.items) {
        if (item.node !== at.id || item.root !== at.rootId || at.rootId !== node.rootId) continue;
        for (const action of item.actions) reach.actions.add(action);
        reach.items.push(item.node);
        if (i === 0) reach.isItem = true;
        // The outermost item names the path.
        reach.path = ['', 'Shared with you', item.as, ...chain.slice(0, i).reverse().map((n) => n.name)].join('/');
      }
    }
    return reach.items.length ? reach : null;
  }

  /** Whether the token may `list` the node: through its root, or through an item. */
  private lists(access: Access, node: MockNode): boolean {
    return this.can(access, node.rootId, 'list') || !!this.itemReach(access, node);
  }

  /** A node as the token sees it: through an item (and not its root), at `/Shared with you/<as>/…`. */
  private viewFor(access: Access, node: MockNode) {
    const view = this.view(node);
    if (this.can(access, node.rootId, 'list')) return view;
    const reach = this.itemReach(access, node);
    return reach ? { ...view, path: reach.path } : view;
  }

  /** Renaming, moving or deleting an item's own node through the item: only its owner does. */
  private refuseItemNode(access: Access, node: MockNode): void {
    if (this.can(access, node.rootId, 'write')) return;
    if (this.itemReach(access, node)?.isItem) throw new HttpError(403, 'forbidden', 'Only its owner can rename, move or delete a shared item.');
  }

  // --- internal API --------------------------------------------------------------------------

  private createWorkspace(body: Record<string, unknown>): RouteResult {
    const workspaceId = String(body.workspaceId ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) throw new HttpError(400, 'invalid', 'workspaceId must be a UUID');
    if (this.workspaces.has(workspaceId)) return [200, {}];
    this.workspaces.set(workspaceId, { name: String(body.name ?? ''), seq: 0 });
    return [201, {}];
  }

  private roots(workspaceId: string): MockNode[] {
    return [...this.nodes.values()].filter((n) => n.workspaceId === workspaceId && n.parentId === null && !n.deleted);
  }

  private async createRoot(workspaceId: string, body: Record<string, unknown>): Promise<RouteResult> {
    if (!this.workspaces.has(workspaceId)) throw new HttpError(404, 'not_found', 'Unknown workspace');
    const rootId = typeof body.rootId === 'string' ? body.rootId : randomUUID();
    if ((body.private === true) !== isPrivateRoot(rootId)) {
      throw new HttpError(400, 'invalid', "A private root's rootId is a version-8 UUID, and only a private root's is");
    }
    const existing = this.nodes.get(rootId);
    if (existing) return [200, this.view(existing)];
    const name = checkRootName(body.name, isPrivateRoot(rootId));
    // Private roots' names needn't be unique: every person's own is "Private".
    if (!isPrivateRoot(rootId) && this.roots(workspaceId).some((r) => !isPrivateRoot(r.id) && r.name.toLowerCase() === name.toLowerCase())) {
      throw new HttpError(409, 'name_taken', 'A root with that name exists');
    }
    const by = (body.by as Partial<Author> | undefined) ?? { userId: 'system', name: 'Otterflo', agent: null };
    // Who the API says acted, but never a run: that comes from a token's `run` claim only.
    const root = this.add({
      id: rootId,
      workspaceId,
      parentId: null,
      rootId,
      kind: 'folder',
      name,
      by: { userId: String(by.userId), name: String(by.name), agent: by.agent ?? null, runId: null, device: null },
    });
    await this.emit(root, 'create', root.updatedBy);
    return [201, this.view(root)];
  }

  private async renameRoot(workspaceId: string, rootId: string, body: Record<string, unknown>): Promise<RouteResult> {
    const root = this.nodes.get(rootId);
    if (!root || root.workspaceId !== workspaceId || root.parentId !== null || root.deleted) throw new HttpError(404, 'not_found', 'No such root');
    const name = checkRootName(body.name, isPrivateRoot(rootId));
    if (!isPrivateRoot(rootId) && this.roots(workspaceId).some((r) => r.id !== rootId && !isPrivateRoot(r.id) && r.name.toLowerCase() === name.toLowerCase())) {
      throw new HttpError(409, 'name_taken', 'A root with that name exists');
    }
    root.name = name;
    root.updatedAt = now();
    await this.emit(root, 'rename', root.updatedBy);
    return [200, this.view(root)];
  }

  private async archiveRoot(workspaceId: string, rootId: string): Promise<RouteResult> {
    const root = this.nodes.get(rootId);
    if (root && root.workspaceId === workspaceId && !root.deleted) {
      root.deleted = true;
      await this.emit(root, 'delete', root.updatedBy);
    }
    return undefined;
  }

  // --- public API ----------------------------------------------------------------------------

  private visible(access: Access): MockNode[] {
    return [...this.nodes.values()].filter(
      (n) => n.workspaceId === access.workspaceId && !this.isDeleted(n) && this.lists(access, n),
    );
  }

  private tree(access: Access): RouteResult {
    const ws = this.workspaces.get(access.workspaceId)!;
    return [200, { cursor: String(ws.seq), full: true, nodes: this.visible(access).map((n) => this.viewFor(access, n)), removed: [] }];
  }

  /**
   * `GET /v1/tree` with `under`, `depth`, `match` or `limit`: part of the tree, shallowest first,
   * then by folded name, then id. Null without any of them (the whole tree).
   */
  private listing(access: Access, params: URLSearchParams): RouteResult | null {
    const [under, depth, match, limit] = ['under', 'depth', 'match', 'limit'].map((name) => params.get(name));
    if (under === null && depth === null && match === null && limit === null) return null;
    if (params.has('since')) throw new HttpError(400, 'invalid', "since can't be combined with under, depth, match or limit");
    const levels = depth === null ? null : Number(depth);
    if (levels !== null && !(Number.isInteger(levels) && levels >= 1)) throw new HttpError(400, 'invalid', 'depth counts from 1');
    const most = limit === null ? null : Number(limit);
    if (most !== null && !(Number.isInteger(most) && most >= 1)) throw new HttpError(400, 'invalid', 'limit is at least 1');
    const text = match === null ? null : fold(match.trim());
    if (text === '') throw new HttpError(400, 'invalid', 'match is part of a name');
    let base: MockNode | null = null;
    if (under !== null) {
      if (!/^[0-9a-f-]{36}$/i.test(under)) throw new HttpError(400, 'invalid', 'under is a folder id');
      base = this.node(access, under, 'list');
      if (base.kind === 'file') throw new HttpError(400, 'invalid', 'under is a file; give a folder');
    }
    const top = base ? this.levelOf(base) : 0;
    const found = this.visible(access)
      .filter((node) => !base || this.isBelow(node, base))
      .map((node) => ({ node, level: this.levelOf(node) - top, name: fold(node.name) }))
      .filter((item) => (levels === null || item.level <= levels) && (text === null || item.name.includes(text)))
      .sort((a, b) => a.level - b.level || compare(a.name, b.name) || compare(a.node.id, b.node.id));
    const truncated = most !== null && found.length > most;
    const ws = this.workspaces.get(access.workspaceId)!;
    return [200, { cursor: String(ws.seq), nodes: found.slice(0, most ?? undefined).map((item) => this.viewFor(access, item.node)), truncated }];
  }

  /** 1 for a share root. */
  private levelOf(node: MockNode): number {
    let level = 1;
    for (let n = node; n.parentId; n = this.nodes.get(n.parentId)!) level++;
    return level;
  }

  private isBelow(node: MockNode, folder: MockNode): boolean {
    for (let n = node.parentId ? this.nodes.get(node.parentId) : undefined; n; n = n.parentId ? this.nodes.get(n.parentId) : undefined) {
      if (n.id === folder.id) return true;
    }
    return false;
  }

  private resolve(access: Access, path: string): MockNode {
    const segments = path.split('/').filter(Boolean);
    let current: MockNode | undefined;
    if (segments[0]?.toLowerCase() === 'shared with you' && access.items.length) {
      const item = access.items.find((candidate) => candidate.as.toLowerCase() === (segments[1] ?? '').toLowerCase());
      const node = item ? this.nodes.get(item.node) : undefined;
      if (!item || !node || node.rootId !== item.root || this.isDeleted(node)) throw new HttpError(404, 'not_found', `Nothing at ${path}`);
      current = node;
      for (const segment of segments.slice(2)) {
        current = [...this.nodes.values()].find((n) => n.parentId === current!.id && !this.isDeleted(n) && n.name.toLowerCase() === segment.toLowerCase());
        if (!current) throw new HttpError(404, 'not_found', `Nothing at ${path}`);
      }
      return current;
    }
    for (const segment of segments) {
      const parentId: string | null = current?.id ?? null;
      current = this.visible(access).find((n) => n.parentId === parentId && n.name.toLowerCase() === segment.toLowerCase());
      // A person's own root by its other name: "My files" (before 2026-12-08) and "Private", as names.rs's private_alias.
      const alias = parentId === null ? privateAlias(segment) : null;
      if (!current && alias) {
        current = this.visible(access).find((n) => n.parentId === null && isPrivateRoot(n.id) && n.name.toLowerCase() === alias.toLowerCase());
      }
      if (!current) throw new HttpError(404, 'not_found', `Nothing at ${path}`);
    }
    if (!current) throw new HttpError(404, 'not_found', 'The workspace root is not a node');
    return current;
  }

  private node(access: Access, id: string, action: Action): MockNode {
    const node = this.nodes.get(id);
    if (!node || node.workspaceId !== access.workspaceId || this.isDeleted(node) || !this.lists(access, node)) {
      throw new HttpError(404, 'not_found', 'No such node');
    }
    this.require(access, node, action);
    return node;
  }

  // --- repo folders (as the storage service's repo_folders.rs) ---------------------------------

  /** The repo folder that is `node` or holds it. */
  private repoHolding(node: MockNode): { id: string; repo: string } | null {
    for (let n: MockNode | undefined = node; n; n = n.parentId ? this.nodes.get(n.parentId) : undefined) {
      const repo = this.repoFolders.get(n.id);
      if (repo && !this.isDeleted(n)) return { id: n.id, repo };
    }
    return null;
  }

  private refuseInside(node: MockNode): void {
    const held = this.repoHolding(node);
    if (!held) return;
    const path = this.pathOf(this.nodes.get(held.id)!);
    throw new HttpError(409, 'repo_folder', `This folder is the GitHub repo ${held.repo}. Changes go through a task's branch.`, undefined, { repo: held.repo, path });
  }

  private refuseAround(node: MockNode): void {
    this.refuseInside(node);
    if (node.kind !== 'folder' || node.parentId === null) return;
    for (const [id, repo] of this.repoFolders) {
      const folder = this.nodes.get(id);
      if (!folder || id === node.id || this.isDeleted(folder)) continue;
      for (let n = folder.parentId ? this.nodes.get(folder.parentId) : undefined; n; n = n.parentId ? this.nodes.get(n.parentId) : undefined) {
        if (n.id === node.id) {
          const path = this.pathOf(folder);
          throw new HttpError(409, 'holds_repo_folder', `This folder holds the GitHub repo ${repo}, at ${path}. Unmount the repo in Otterflo first.`, undefined, { repo, path });
        }
      }
    }
  }

  private markRepoFolder(workspaceId: string, nodeId: string, body: Record<string, unknown>): RouteResult {
    const node = this.nodes.get(nodeId);
    if (!node || node.workspaceId !== workspaceId || this.isDeleted(node)) throw new HttpError(404, 'not_found', 'Folder not found');
    if (node.kind !== 'folder' || node.parentId === null) throw new HttpError(400, 'invalid', 'A repo is mounted on a folder inside a team folder');
    this.refuseInside(this.nodes.get(node.parentId)!);
    this.refuseAround(node);
    if ([...this.nodes.values()].some((n) => n.parentId === node.id && !n.deleted)) {
      throw new HttpError(409, 'not_empty', 'The folder already holds files. A repo is mounted on an empty folder.');
    }
    this.repoFolders.set(node.id, String(body.repo ?? ''));
    return [200, { nodeId: node.id, repo: body.repo, path: this.pathOf(node) }];
  }

  private async createNode(access: Access, body: Record<string, unknown>): Promise<RouteResult> {
    const parent = this.node(access, String(body.parentId ?? ''), 'write');
    if (parent.kind !== 'folder') throw new HttpError(400, 'invalid', 'Parent is a file');
    this.refuseInside(parent);
    const name = this.freeName(parent, checkName(body.name));
    const kind = body.kind === 'file' ? 'file' : 'folder';
    const node = this.add({ id: randomUUID(), workspaceId: parent.workspaceId, parentId: parent.id, rootId: parent.rootId, kind, name, by: access.author });
    if (kind === 'file') this.addVersion(node, Buffer.alloc(0), typeof body.mediaType === 'string' ? body.mediaType : null, access.author, null);
    await this.emit(node, 'create', access.author);
    return [201, this.viewFor(access, node)];
  }

  private async createFile(access: Access, parentId: string, rawName: string, content: Buffer, mediaType: string | null): Promise<RouteResult> {
    const parent = this.node(access, parentId, 'write');
    if (parent.kind !== 'folder') throw new HttpError(400, 'invalid', 'Parent is a file');
    this.refuseInside(parent);
    const name = this.freeName(parent, checkName(rawName));
    const node = this.add({ id: randomUUID(), workspaceId: parent.workspaceId, parentId: parent.id, rootId: parent.rootId, kind: 'file', name, by: access.author });
    const version = this.addVersion(node, content, mediaType, access.author, null);
    await this.emit(node, 'create', access.author);
    return [201, { node: this.viewFor(access, node), version: versionView(version) }];
  }

  private async saveContent(access: Access, node: MockNode, baseVersion: number, content: Buffer, mediaType: string | null): Promise<RouteResult> {
    this.require(access, node, 'write');
    if (node.kind !== 'file') throw new HttpError(400, 'invalid', 'Not a file');
    this.refuseInside(node);
    if (!Number.isInteger(baseVersion) || baseVersion < 1) throw new HttpError(400, 'invalid', 'baseVersion is required');
    const latest = node.versions.at(-1)!;
    if (baseVersion !== latest.version) {
      throw new HttpError(409, 'conflict', 'Someone else saved first', { current: versionView(latest) });
    }
    const version = this.addVersion(node, content, mediaType, access.author, null);
    await this.emit(node, 'update', access.author);
    return [200, { node: this.viewFor(access, node), version: versionView(version) }];
  }

  /** A move into another share root needs write there and a move ticket for exactly this move (contracts/access-token.md). */
  private async checkMoveTicket(access: Access, node: MockNode, parent: MockNode, ticket: unknown): Promise<void> {
    this.require(access, parent, 'write');
    if (typeof ticket !== 'string' || !ticket) throw new HttpError(403, 'cross_root_move', 'Moving to another team folder needs a move ticket');
    let claims: Record<string, unknown>;
    try {
      claims = await this.verify(ticket, 'otterflo-storage:move');
    } catch (error) {
      throw new HttpError(403, 'invalid_move_ticket', `The move ticket is not valid: ${(error as Error).message}`);
    }
    const matches =
      claims.ws === access.workspaceId &&
      claims.sub === access.author.userId &&
      claims.node === node.id &&
      claims.to === parent.id &&
      claims.fromRoot === node.rootId &&
      claims.toRoot === parent.rootId;
    if (!matches) throw new HttpError(403, 'invalid_move_ticket', 'The move ticket is for another move');
  }

  /** Rename, or move within the same share root (or into another one, with a move ticket). Share roots are renamed through the internal API. */
  private async updateNode(access: Access, node: MockNode, body: Record<string, unknown>): Promise<RouteResult> {
    this.require(access, node, 'write');
    this.refuseItemNode(access, node);
    if (node.parentId === null) throw new HttpError(403, 'forbidden', 'Team folders are renamed through the product API');
    this.refuseAround(node);
    if (body.name === undefined && body.parentId === undefined) throw new HttpError(400, 'invalid', 'Give a new name, a new parentId, or both');
    const name = body.name === undefined ? node.name : checkName(body.name);
    let parent = this.nodes.get(node.parentId)!;
    const moving = typeof body.parentId === 'string' && body.parentId !== node.parentId;
    if (moving) {
      parent = this.node(access, String(body.parentId), 'list');
      // Through items, a move stays inside one of them, with write there.
      if (!this.can(access, node.rootId, 'write')) {
        const from = this.itemReach(access, node);
        const to = this.itemReach(access, parent);
        if (!from || !to || !to.actions.has('write') || !from.items.some((item) => to.items.includes(item))) {
          throw new HttpError(403, 'forbidden', 'Nothing moves out of a shared item.');
        }
      }
      if (parent.rootId !== node.rootId) await this.checkMoveTicket(access, node, parent, body.moveTicket);
      if (parent.kind !== 'folder') throw new HttpError(400, 'invalid', 'You can only move into a folder');
      this.refuseInside(parent);
      for (let n: MockNode | undefined = parent; n; n = n.parentId ? this.nodes.get(n.parentId) : undefined) {
        if (n.id === node.id) throw new HttpError(400, 'invalid', "A folder can't move into itself");
      }
    }
    if (!moving && name === node.name) return [200, this.viewFor(access, node)];
    const taken = [...this.nodes.values()].some(
      (n) => n.parentId === parent.id && n.id !== node.id && !n.deleted && n.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) throw new HttpError(409, 'name_taken', 'That name is taken in this folder');
    node.name = name;
    node.parentId = parent.id;
    node.updatedAt = now();
    node.updatedBy = access.author;
    const leftRoot = parent.rootId === node.rootId ? null : node.rootId;
    if (leftRoot) {
      // Everything inside moves to the new root too.
      const inside = (id: string): MockNode[] => [...this.nodes.values()].filter((n) => n.parentId === id).flatMap((n) => [n, ...inside(n.id)]);
      for (const moved of [node, ...inside(node.id)]) moved.rootId = parent.rootId;
    }
    await this.emit(node, moving ? 'move' : 'rename', access.author, leftRoot);
    return [200, this.viewFor(access, node)];
  }

  /** Soft-deletes a node and everything in it (one event, for the node itself). */
  private async deleteNode(access: Access, node: MockNode): Promise<RouteResult> {
    this.require(access, node, 'write');
    this.refuseItemNode(access, node);
    if (node.parentId === null) throw new HttpError(403, 'forbidden', 'Team folders are archived through the product API');
    this.refuseAround(node);
    node.deleted = true;
    await this.emit(node, 'delete', access.author);
    return undefined;
  }

  /**
   * Brings back what one delete took (one event, for the node itself), with a number in its name
   * when that is taken since. What had been deleted in it before has its own mark, and stays
   * deleted. Here it takes write in the team folder: who else may, and the limits, are tested in
   * apps/storage (tests/undelete.rs).
   */
  private async undelete(access: Access, id: string): Promise<RouteResult> {
    const node = this.nodes.get(id);
    const parent = node?.parentId ? this.nodes.get(node.parentId) : undefined;
    if (!node || !parent || node.workspaceId !== access.workspaceId || !this.isDeleted(node) || !this.can(access, node.rootId, 'write')) {
      throw new HttpError(404, 'not_found', 'Node not found');
    }
    if (this.isDeleted(parent)) throw new HttpError(409, 'parent_gone', 'The folder it was in is deleted too. Bring that folder back first.');
    this.refuseInside(parent);
    const dot = node.name.lastIndexOf('.');
    const [stem, ending] = dot > 0 ? [node.name.slice(0, dot), node.name.slice(dot)] : [node.name, ''];
    for (let number = 2; this.isTaken(parent, node.name); number++) node.name = `${stem} ${number}${ending}`;
    node.deleted = false;
    // A file is still by whoever wrote its last version.
    if (node.kind === 'folder') {
      node.updatedAt = now();
      node.updatedBy = access.author;
    }
    await this.emit(node, 'restore', access.author);
    return [201, this.viewFor(access, node)];
  }

  private readContent(access: Access, node: MockNode, rawVersion: string | null): RouteResult {
    this.require(access, node, 'read');
    if (node.kind !== 'file') throw new HttpError(400, 'invalid', 'Not a file');
    const version = rawVersion ? node.versions.find((v) => v.version === Number(rawVersion)) : node.versions.at(-1);
    if (!version) throw new HttpError(404, 'not_found', 'No such version');
    return new RawResponse(200, {
      'content-type': version.mediaType ?? 'application/octet-stream',
      etag: `"${version.contentHash}"`,
      'x-otterflo-version': String(version.version),
    }, version.content);
  }

  private versions(access: Access, node: MockNode): RouteResult {
    this.require(access, node, 'read');
    return [200, { versions: [...node.versions].reverse().map(versionView) }];
  }

  private async restore(access: Access, node: MockNode, body: Record<string, unknown>): Promise<RouteResult> {
    this.require(access, node, 'write');
    this.refuseInside(node);
    const latest = node.versions.at(-1)!;
    const base = body.baseVersion ?? latest.version;
    if (!Number.isInteger(base) || Number(base) < 1) throw new HttpError(400, 'invalid', 'baseVersion counts from 1');
    if (base !== latest.version) throw new HttpError(409, 'conflict', 'Someone else saved first', { current: versionView(latest) });
    const from = node.versions.find((v) => v.version === Number(body.version));
    if (!from) throw new HttpError(404, 'not_found', 'No such version');
    const version = this.addVersion(node, from.content, from.mediaType, access.author, from.version);
    await this.emit(node, 'restore', access.author);
    return [200, { node: this.viewFor(access, node), version: versionView(version) }];
  }

  // --- model ---------------------------------------------------------------------------------

  private add(input: { id: string; workspaceId: string; parentId: string | null; rootId: string; kind: 'folder' | 'file'; name: string; by: Author }): MockNode {
    const at = now();
    const node: MockNode = { ...input, createdAt: at, updatedAt: at, updatedBy: input.by, deleted: false, versions: [] };
    this.nodes.set(node.id, node);
    return node;
  }

  private addVersion(node: MockNode, content: Buffer, mediaType: string | null, by: Author, restoredFrom: number | null): Version {
    const version: Version = {
      nodeId: node.id,
      version: (node.versions.at(-1)?.version ?? 0) + 1,
      size: content.length,
      contentHash: hash(content),
      mediaType,
      createdAt: now(),
      createdBy: by,
      restoredFrom,
      content: Buffer.from(content),
    };
    node.versions.push(version);
    node.updatedAt = version.createdAt;
    node.updatedBy = by;
    return version;
  }

  private isTaken(parent: MockNode, name: string): boolean {
    return [...this.nodes.values()].some((n) => n.parentId === parent.id && !n.deleted && n.name.toLowerCase() === name.toLowerCase());
  }

  private freeName(parent: MockNode, name: string): string {
    if (this.isTaken(parent, name)) throw new HttpError(409, 'name_taken', 'That name is taken in this folder');
    return name;
  }

  private isDeleted(node: MockNode): boolean {
    for (let n: MockNode | undefined = node; n; n = n.parentId ? this.nodes.get(n.parentId) : undefined) {
      if (n.deleted) return true;
    }
    return false;
  }

  pathOf(node: MockNode): string {
    const names: string[] = [];
    for (let n: MockNode | undefined = node; n; n = n.parentId ? this.nodes.get(n.parentId) : undefined) names.unshift(n.name);
    return `/${names.join('/')}`;
  }

  private view(node: MockNode) {
    const latest = node.versions.at(-1);
    return {
      id: node.id,
      parentId: node.parentId,
      rootId: node.rootId,
      kind: node.kind,
      name: node.name,
      path: this.pathOf(node),
      size: latest?.size ?? null,
      version: latest?.version ?? null,
      mediaType: latest?.mediaType ?? null,
      contentHash: latest?.contentHash ?? null,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
      updatedBy: node.updatedBy,
    };
  }

  private async emit(node: MockNode, kind: ChangeEvent['kind'], by: Author, fromRootId: string | null = null): Promise<void> {
    const ws = this.workspaces.get(node.workspaceId);
    if (!ws) return;
    ws.seq += 1;
    const latest = node.versions.at(-1);
    await this.options.onEvent?.({
      seq: ws.seq,
      workspaceId: node.workspaceId,
      nodeId: node.id,
      rootId: node.rootId,
      fromRootId,
      parentId: node.parentId,
      kind,
      nodeKind: node.kind,
      name: node.name,
      path: this.pathOf(node),
      version: latest?.version ?? null,
      size: latest?.size ?? null,
      mediaType: latest?.mediaType ?? null,
      by,
      at: now(),
    });
  }
}

class RawResponse {
  constructor(
    readonly status: number,
    readonly headers: Record<string, string>,
    readonly body: Buffer,
  ) {}
}

type RouteResult = [number, unknown] | RawResponse | undefined;

function versionView(version: Version) {
  const { content: _content, ...view } = version;
  return view;
}

function json(body: Buffer): Record<string, unknown> {
  if (!body.length) return {};
  try {
    return JSON.parse(body.toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'invalid', 'Body is not JSON');
  }
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** A private root's id is a version-8 UUID, as the storage service tells them apart. */
/** The other name of a person's own root, for a path's first name: "Private" for "My files" and back. */
function privateAlias(name: string): string | null {
  const key = name.toLowerCase();
  return key === 'my files' ? 'Private' : key === 'private' ? 'My files' : null;
}

/** A share root's name: a team folder can't take "Private", "My files", "From chats", "Favorites" or "Shared with you", as the storage service's names.rs. */
function checkRootName(value: unknown, isPrivate: boolean): string {
  const name = checkName(value);
  if (!isPrivate && ['private', 'my files', 'from chats', 'favorites', 'shared with you'].includes(name.toLowerCase())) {
    throw new HttpError(400, 'invalid', "That name is kept for Otterflo's own folders: Private, Favorites, Shared with you and From chats.");
  }
  return name;
}

function isPrivateRoot(rootId: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-8/i.test(rootId);
}
