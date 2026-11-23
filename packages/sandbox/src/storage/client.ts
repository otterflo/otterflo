// The storage service's public routes this package uses (contracts/storage-api.yaml), as one
// person and agent with the run's storage token. Server to server, so plain fetch.

export interface StorageAuthor {
  userId: string;
  name: string;
  agent?: { id: string; name: string } | null;
}

export interface StorageNode {
  id: string;
  parentId: string | null;
  rootId: string;
  kind: 'folder' | 'file';
  name: string;
  path: string;
  size?: number | null;
  version?: number | null;
  mediaType?: string | null;
  contentHash?: string | null;
  updatedAt: string;
  updatedBy: StorageAuthor;
}

export interface StorageVersion {
  nodeId: string;
  version: number;
  size: number;
  contentHash: string;
  mediaType?: string | null;
  createdAt: string;
  createdBy: StorageAuthor;
}

export interface CommitResult {
  node: StorageNode;
  version: StorageVersion;
}

export interface StorageClientOptions {
  /** Base URL, such as http://storage:4303. */
  baseUrl: string;
  /** A current storage token. Called for every request. */
  token: () => Promise<string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** A storage request that failed. `code` comes from the error body, such as `conflict` or `name_taken`. */
export class StorageError extends Error {
  override name = 'StorageError';
  readonly status: number;
  readonly code: string;
  /** For `409 conflict` on a save: the version someone else saved. */
  readonly current?: StorageVersion;

  constructor(status: number, code: string, message: string, current?: StorageVersion) {
    super(message);
    this.status = status;
    this.code = code;
    if (current) this.current = current;
  }
}

/** Worth trying again: the storage service, or the API for a token, was down or busy. */
export function isTransientStorageError(error: unknown): boolean {
  return error instanceof StorageError && (error.status === 0 || error.status === 429 || error.status >= 500);
}

export class StorageClient {
  readonly #baseUrl: string;
  readonly #token: () => Promise<string>;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: StorageClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.#token = options.token;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#timeoutMs = options.timeoutMs ?? 60_000;
  }

  async tree(): Promise<StorageNode[]> {
    const response = await this.#json<{ nodes: StorageNode[] }>('GET', '/v1/tree');
    return response.nodes;
  }

  /** The node at a path, or null when there is none. */
  async resolve(path: string): Promise<StorageNode | null> {
    try {
      return await this.#json<StorageNode>('GET', `/v1/resolve?path=${encodeURIComponent(path)}`);
    } catch (error) {
      if (error instanceof StorageError && error.status === 404) return null;
      throw error;
    }
  }

  /** A file's latest content and the version it is. */
  async read(nodeId: string): Promise<{ bytes: Uint8Array; version: number | null; mediaType: string | null }> {
    const response = await this.#send('GET', `/v1/nodes/${encodeURIComponent(nodeId)}/content`, { accept: '*/*' });
    const version = Number(response.headers.get('x-otterflo-version'));
    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      version: Number.isInteger(version) && version > 0 ? version : null,
      mediaType: response.headers.get('content-type'),
    };
  }

  /** Saves new content. A save after someone else's throws `StorageError` 409 with `current`. */
  save(nodeId: string, bytes: Uint8Array, options: { baseVersion: number; mediaType?: string | null }): Promise<CommitResult> {
    return this.#json<CommitResult>('PUT', `/v1/nodes/${encodeURIComponent(nodeId)}/content?baseVersion=${options.baseVersion}`, {
      body: bytes,
      contentType: options.mediaType || 'application/octet-stream',
    });
  }

  /** Creates a file. A taken name throws `StorageError` 409 with code `name_taken`. */
  createFile(parentId: string, name: string, bytes: Uint8Array, mediaType: string): Promise<CommitResult> {
    const query = `parentId=${encodeURIComponent(parentId)}&name=${encodeURIComponent(name)}`;
    return this.#json<CommitResult>('POST', `/v1/files?${query}`, { body: bytes, contentType: mediaType });
  }

  createFolder(parentId: string, name: string): Promise<StorageNode> {
    return this.#json<StorageNode>('POST', '/v1/nodes', { json: { parentId, name, kind: 'folder' } });
  }

  /** Renames a node in its folder, such as `Brief.md` to `brief.md`. */
  rename(nodeId: string, name: string): Promise<StorageNode> {
    return this.#json<StorageNode>('PATCH', `/v1/nodes/${encodeURIComponent(nodeId)}`, { json: { name } });
  }

  /** Soft-deletes a node. */
  async remove(nodeId: string): Promise<void> {
    await this.#json<void>('DELETE', `/v1/nodes/${encodeURIComponent(nodeId)}`);
  }

  async #json<T>(method: string, path: string, body?: { json?: unknown; body?: Uint8Array; contentType?: string }): Promise<T> {
    const response = await this.#send(method, path, { accept: 'application/json', ...body });
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async #send(
    method: string,
    path: string,
    options: { accept: string; json?: unknown; body?: Uint8Array; contentType?: string },
    retried = false,
  ): Promise<Response> {
    let token: string;
    try {
      token = await this.#token();
    } catch (cause) {
      // The worker's API client says whether trying again can help (the API was down).
      const transient = (cause as { transient?: unknown } | null)?.transient === true;
      const reason = cause instanceof Error ? cause.message : String(cause);
      const error = new StorageError(transient ? 503 : 403, 'token_unavailable', `The run could not get a storage token: ${reason}`);
      (error as Error).cause = cause;
      throw error;
    }
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: options.accept };
    let body: RequestInit['body'];
    if (options.json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(options.json);
    } else if (options.body !== undefined) {
      headers['content-type'] = options.contentType ?? 'application/octet-stream';
      body = options.body;
    }

    let response: Response;
    try {
      response = await this.#fetch(this.#baseUrl + path, { method, headers, body, signal: AbortSignal.timeout(this.#timeoutMs) });
    } catch (cause) {
      const reason = cause instanceof Error && cause.name === 'TimeoutError' ? 'did not answer in time' : 'is not reachable';
      const error = new StorageError(503, 'storage_unavailable', `The storage service ${reason}.`);
      (error as Error).cause = cause;
      throw error;
    }
    // A token can expire between requests: ask for a current one and try once more.
    if (response.status === 401 && !retried) return this.#send(method, path, options, true);
    if (response.ok) return response;

    const text = await response.text().catch(() => '');
    let parsed: { error?: { code?: string; message?: string }; current?: StorageVersion } = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      // Not JSON: keep the status.
    }
    throw new StorageError(
      response.status,
      parsed.error?.code ?? (response.status >= 500 ? 'storage_unavailable' : `http_${response.status}`),
      parsed.error?.message ?? `The storage service answered ${response.status}.`,
      parsed.current,
    );
  }
}
