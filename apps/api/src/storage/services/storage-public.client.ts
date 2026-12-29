import { Injectable } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { idSegment, readCapped, StorageError, storageFetch, storageJson } from '../lib/storage-http.js';
import type { CommitResult, FileContent, StorageNode, StorageVersion, TreeListing, TreeQuery, TreeResponse } from '../lib/storage.types.js';

/** The storage service's public API, as one person (or agent) with one access token. */
export class StorageSession {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  tree(): Promise<TreeResponse> {
    return storageJson<TreeResponse>(this.baseUrl, '/v1/tree', { token: this.token, timeoutMs: 20_000 });
  }

  /** Part of the tree: a folder's descendants, a number of levels, or names matching a text. */
  list(query: TreeQuery): Promise<TreeListing> {
    return storageJson<TreeListing>(this.baseUrl, '/v1/tree', { token: this.token, query: { ...query }, timeoutMs: 20_000 });
  }

  /** A node by id, or null when there is none (or the token can't see it). */
  async node(nodeId: string, options: { timeoutMs?: number } = {}): Promise<StorageNode | null> {
    try {
      return await storageJson<StorageNode>(this.baseUrl, `/v1/nodes/${idSegment(nodeId)}`, { token: this.token, timeoutMs: options.timeoutMs });
    } catch (error) {
      if (error instanceof StorageError && error.status === 404) return null;
      throw error;
    }
  }

  /** The node at a path, or null when there is none (or the token can't see it). */
  async resolve(path: string): Promise<StorageNode | null> {
    try {
      return await storageJson<StorageNode>(this.baseUrl, '/v1/resolve', { token: this.token, query: { path } });
    } catch (error) {
      if (error instanceof StorageError && error.status === 404) return null;
      throw error;
    }
  }

  createFolder(parentId: string, name: string): Promise<StorageNode> {
    return storageJson<StorageNode>(this.baseUrl, '/v1/nodes', {
      method: 'POST',
      token: this.token,
      json: { parentId, name, kind: 'folder' },
    });
  }

  createFile(parentId: string, name: string, content: Buffer, mediaType: string): Promise<CommitResult> {
    return storageJson<CommitResult>(this.baseUrl, '/v1/files', {
      method: 'POST',
      token: this.token,
      query: { parentId, name },
      body: content,
      contentType: mediaType,
      timeoutMs: 60_000,
    });
  }

  /** Saves new content. A stale `baseVersion` throws StorageError 409 with `current`. */
  async saveContent(nodeId: string, baseVersion: number, content: Buffer, mediaType: string): Promise<CommitResult> {
    return storageJson<CommitResult>(this.baseUrl, `/v1/nodes/${idSegment(nodeId)}/content`, {
      method: 'PUT',
      token: this.token,
      query: { baseVersion },
      body: content,
      contentType: mediaType,
      timeoutMs: 60_000,
    });
  }

  /** With `maxBytes`, a larger file throws FileTooLargeError and is never held in memory whole. */
  async readContent(nodeId: string, version?: number, options: { maxBytes?: number } = {}): Promise<FileContent> {
    const response = await storageFetch(this.baseUrl, `/v1/nodes/${idSegment(nodeId)}/content`, {
      token: this.token,
      query: { version },
      headers: { accept: '*/*' },
      timeoutMs: 60_000,
    });
    const versionHeader = response.headers.get('x-otterflo-version');
    return {
      bytes: options.maxBytes === undefined ? Buffer.from(await response.arrayBuffer()) : await readCapped(response, options.maxBytes),
      mediaType: response.headers.get('content-type'),
      version: versionHeader ? Number(versionHeader) : (version ?? null),
    };
  }

  async versions(nodeId: string): Promise<StorageVersion[]> {
    const { versions } = await storageJson<{ versions: StorageVersion[] }>(
      this.baseUrl,
      `/v1/nodes/${idSegment(nodeId)}/versions`,
      { token: this.token },
    );
    return versions;
  }

  async restore(nodeId: string, version: number): Promise<CommitResult> {
    return storageJson<CommitResult>(this.baseUrl, `/v1/nodes/${idSegment(nodeId)}/restore`, {
      method: 'POST',
      token: this.token,
      json: { version },
    });
  }

  /** Renames a file or folder in its folder (not a team folder). A name in use is StorageError 409. */
  async rename(nodeId: string, name: string): Promise<StorageNode> {
    return storageJson<StorageNode>(this.baseUrl, `/v1/nodes/${idSegment(nodeId)}`, { method: 'PATCH', token: this.token, json: { name } });
  }

  /** Deletes (softly) a file, or a folder and everything in it. */
  async remove(nodeId: string): Promise<void> {
    await storageFetch(this.baseUrl, `/v1/nodes/${idSegment(nodeId)}`, { method: 'DELETE', token: this.token });
  }
}

/** Opens StorageSessions against the storage service (server to server, STORAGE_INTERNAL_URL). */
@Injectable()
export class StoragePublicClient {
  private readonly baseUrl: string;

  constructor(@InjectEnv() env: Env) {
    this.baseUrl = env.STORAGE_INTERNAL_URL;
  }

  withToken(token: string): StorageSession {
    return new StorageSession(this.baseUrl, token);
  }
}
