// An in-memory storage service for tests, served through a `fetch` function. It follows
// contracts/storage-api.yaml for the routes this package uses.
import { randomUUID } from 'node:crypto';
import type { StorageNode, StorageVersion } from '../storage/client.js';

interface Version {
  version: number;
  bytes: Uint8Array;
  mediaType: string;
}

interface Node {
  id: string;
  parentId: string | null;
  rootId: string;
  kind: 'folder' | 'file';
  name: string;
  deleted: boolean;
  versions: Version[];
}

const author = { userId: 'user-priya', name: 'Priya Shah', agent: { id: 'opencode', name: 'OpenCode' } };

export class FakeStorage {
  readonly nodes = new Map<string, Node>();
  readonly requests: { method: string; path: string; token: string | null }[] = [];
  /** Tokens the fake accepts. Empty means any. */
  readonly validTokens = new Set<string>();
  /** The next this many requests answer 503, as a storage service that is restarting does. */
  unavailable = 0;

  addRoot(name: string): string {
    const id = randomUUID();
    this.nodes.set(id, { id, parentId: null, rootId: id, kind: 'folder', name, deleted: false, versions: [] });
    return id;
  }

  addFolder(path: string): string {
    const segments = path.split('/').filter(Boolean);
    let parent = this.#child(null, segments[0] as string)?.id ?? this.addRoot(segments[0] as string);
    for (const name of segments.slice(1)) {
      parent = this.#child(parent, name)?.id ?? this.#create(parent, name, 'folder').id;
    }
    return parent;
  }

  addFile(path: string, content: string, mediaType = 'text/markdown; charset=utf-8'): string {
    const segments = path.split('/').filter(Boolean);
    const name = segments.pop() as string;
    const parent = this.addFolder(`/${segments.join('/')}`);
    const node = this.#create(parent, name, 'file');
    node.versions.push({ version: 1, bytes: new TextEncoder().encode(content), mediaType });
    return node.id;
  }

  /** Saves a new version as someone else, as if they edited the file during the run. */
  saveAsSomeoneElse(path: string, content: string): void {
    const node = this.#resolve(path);
    if (!node) throw new Error(`No file at ${path}`);
    const last = node.versions.at(-1) as Version;
    node.versions.push({ version: last.version + 1, bytes: new TextEncoder().encode(content), mediaType: last.mediaType });
  }

  text(path: string): string | undefined {
    const node = this.#resolve(path);
    const last = node?.versions.at(-1);
    return last ? new TextDecoder().decode(last.bytes) : undefined;
  }

  version(path: string): number | undefined {
    return this.#resolve(path)?.versions.at(-1)?.version;
  }

  exists(path: string): boolean {
    return this.#resolve(path) !== undefined;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const token = headers.get('authorization')?.replace(/^Bearer /, '') ?? null;
    this.requests.push({ method, path: url.pathname + url.search, token });
    if (this.validTokens.size > 0 && (!token || !this.validTokens.has(token))) {
      return json(401, { error: { code: 'unauthorized', message: 'The token expired.' } });
    }
    if (this.unavailable > 0) {
      this.unavailable--;
      return json(503, { error: { code: 'storage_unavailable', message: 'The storage service is restarting.' } });
    }
    const body = init?.body ? new Uint8Array(await new Response(init.body).arrayBuffer()) : new Uint8Array();
    return this.#route(method, url, headers, body);
  };

  #route(method: string, url: URL, headers: Headers, body: Uint8Array): Response {
    const path = url.pathname;
    if (method === 'GET' && path === '/v1/tree') {
      const nodes = [...this.nodes.values()].filter((node) => this.#alive(node)).map((node) => this.#node(node));
      return json(200, { cursor: '1', full: true, nodes, removed: [] });
    }
    if (method === 'GET' && path === '/v1/resolve') {
      const node = this.#resolve(url.searchParams.get('path') ?? '');
      return node ? json(200, this.#node(node)) : json(404, { error: { code: 'not_found', message: 'Nothing there.' } });
    }
    if (method === 'POST' && path === '/v1/files') {
      const parent = this.nodes.get(url.searchParams.get('parentId') ?? '');
      const name = url.searchParams.get('name') ?? '';
      if (!parent || !this.#alive(parent)) return json(404, { error: { code: 'not_found', message: 'No such folder.' } });
      if (this.#child(parent.id, name)) return json(409, { error: { code: 'name_taken', message: 'That name is taken.' } });
      const node = this.#create(parent.id, name, 'file');
      node.versions.push({ version: 1, bytes: body, mediaType: headers.get('content-type') ?? 'application/octet-stream' });
      return json(201, this.#commit(node));
    }
    if (method === 'POST' && path === '/v1/nodes') {
      const input = JSON.parse(new TextDecoder().decode(body)) as { parentId: string; name: string; kind: 'folder' | 'file' };
      const parent = this.nodes.get(input.parentId);
      if (!parent || !this.#alive(parent)) return json(404, { error: { code: 'not_found', message: 'No such folder.' } });
      if (this.#child(parent.id, input.name)) return json(409, { error: { code: 'name_taken', message: 'That name is taken.' } });
      return json(201, this.#node(this.#create(parent.id, input.name, input.kind)));
    }
    const match = /^\/v1\/nodes\/([^/]+)(\/content)?$/.exec(path);
    const node = match ? this.nodes.get(decodeURIComponent(match[1] as string)) : undefined;
    if (match && (!node || !this.#alive(node))) return json(404, { error: { code: 'not_found', message: 'Nothing there.' } });
    if (node && match?.[2] && method === 'GET') {
      const last = node.versions.at(-1) as Version;
      return new Response(last.bytes, {
        status: 200,
        headers: { 'content-type': last.mediaType, 'x-otterflo-version': String(last.version) },
      });
    }
    if (node && match?.[2] && method === 'PUT') {
      const base = Number(url.searchParams.get('baseVersion'));
      const last = node.versions.at(-1) as Version;
      if (base !== last.version) {
        return json(409, { error: { code: 'conflict', message: 'Someone saved first.' }, current: this.#version(node, last) });
      }
      node.versions.push({ version: last.version + 1, bytes: body, mediaType: headers.get('content-type') ?? last.mediaType });
      return json(200, this.#commit(node));
    }
    if (node && !match?.[2] && method === 'PATCH') {
      const { name } = JSON.parse(new TextDecoder().decode(body)) as { name: string };
      const clash = this.#child(node.parentId, name);
      if (clash && clash.id !== node.id) return json(409, { error: { code: 'name_taken', message: 'That name is taken.' } });
      node.name = name;
      return json(200, this.#node(node));
    }
    if (node && !match?.[2] && method === 'DELETE') {
      node.deleted = true;
      return new Response(null, { status: 204 });
    }
    return json(404, { error: { code: 'not_found', message: `No route for ${method} ${path}` } });
  }

  #create(parentId: string, name: string, kind: 'folder' | 'file'): Node {
    const parent = this.nodes.get(parentId) as Node;
    const node: Node = { id: randomUUID(), parentId, rootId: parent.rootId, kind, name, deleted: false, versions: [] };
    this.nodes.set(node.id, node);
    return node;
  }

  #child(parentId: string | null, name: string): Node | undefined {
    return [...this.nodes.values()].find(
      (node) => node.parentId === parentId && this.#alive(node) && node.name.toLowerCase() === name.toLowerCase(),
    );
  }

  #resolve(path: string): Node | undefined {
    let current: Node | undefined;
    for (const name of path.split('/').filter(Boolean)) {
      current = this.#child(current?.id ?? null, name);
      if (!current) return undefined;
    }
    return current;
  }

  #alive(node: Node): boolean {
    for (let current: Node | undefined = node; current; current = current.parentId ? this.nodes.get(current.parentId) : undefined) {
      if (current.deleted) return false;
    }
    return true;
  }

  #path(node: Node): string {
    const names: string[] = [];
    for (let current: Node | undefined = node; current; current = current.parentId ? this.nodes.get(current.parentId) : undefined) {
      names.unshift(current.name);
    }
    return `/${names.join('/')}`;
  }

  #node(node: Node): StorageNode {
    const last = node.versions.at(-1);
    return {
      id: node.id,
      parentId: node.parentId,
      rootId: node.rootId,
      kind: node.kind,
      name: node.name,
      path: this.#path(node),
      size: last ? last.bytes.length : null,
      version: last ? last.version : null,
      mediaType: last ? last.mediaType : null,
      contentHash: null,
      updatedAt: new Date(0).toISOString(),
      updatedBy: author,
    };
  }

  #version(node: Node, version: Version): StorageVersion {
    return {
      nodeId: node.id,
      version: version.version,
      size: version.bytes.length,
      contentHash: '0'.repeat(64),
      mediaType: version.mediaType,
      createdAt: new Date(0).toISOString(),
      createdBy: author,
    };
  }

  #commit(node: Node) {
    return { node: this.#node(node), version: this.#version(node, node.versions.at(-1) as Version) };
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
