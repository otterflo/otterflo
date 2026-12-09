import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { idSegment, StorageError, storageJson } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { accessTokenClaims, type ActingAgent } from '../../tokens/lib/access-token.js';
import { signJwt } from '../../tokens/lib/jwt.js';
import { SigningKeysService } from '../../tokens/services/signing-keys.service.js';

/** The memory index reads files as itself: one share root per token, read only (contracts/memory.md, "Kept current"). */
export const MEMORY_INDEX_READER = { userId: 'otterflo-memory-index', name: 'Otterflo memory index' } as const;

/** Otterflo's own saves are "Otterflo for <person>" (contracts/memory.md, "Round trip", Authors). */
export const OTTERFLO_AGENT: ActingAgent = { id: 'otterflo', name: 'Otterflo' };

/** Who a memory write is recorded as: a person, or an agent for them. */
export interface MemoryAuthor {
  userId: string;
  name: string;
  agent: ActingAgent | null;
  runId?: string | null;
}

/** Index tokens are reused until this long before they expire. */
const TOKEN_REUSE_MS = 8 * 60_000;

/** The storage service for one share root, with the node route memory needs. */
export class MemoryStorage {
  constructor(
    readonly files: StorageSession,
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  /** A node by id, or null when it's gone (or out of reach). */
  async node(nodeId: string): Promise<StorageNode | null> {
    try {
      return await storageJson<StorageNode>(this.baseUrl, `/v1/nodes/${idSegment(nodeId)}`, { token: this.token });
    } catch (error) {
      if (error instanceof StorageError && (error.status === 404 || error.status === 403)) return null;
      throw error;
    }
  }
}

/**
 * Storage tokens for memory: the index's, which read one share root (a person root too, since a
 * token that names it reaches it: contracts/access-token.md, "Private roots"), and a writer's for
 * one root as the person (and agent) a change is for, so every save is a version with their name:
 * "Otterflo for Alex Morgan". Never "*": a token reaches the one root it names.
 */
@Injectable()
export class MemoryStorageService {
  private readonly baseUrl: string;
  private readonly readers = new Map<string, { token: string; renewAt: number }>();

  constructor(
    private readonly storage: StoragePublicClient,
    private readonly keys: SigningKeysService,
    @InjectEnv() env: Env,
  ) {
    this.baseUrl = env.STORAGE_INTERNAL_URL;
  }

  /** Read access to one share root, for the index. */
  async reader(workspaceId: string, rootId: string): Promise<MemoryStorage> {
    const cacheKey = `${workspaceId}:${rootId}`;
    const cached = this.readers.get(cacheKey);
    let token = cached && cached.renewAt > Date.now() ? cached.token : null;
    if (!token) {
      const claims = accessTokenClaims({ userId: MEMORY_INDEX_READER.userId, name: MEMORY_INDEX_READER.name, workspaceId, roots: { [rootId]: ['list', 'read'] }, jti: randomUUID() });
      token = signJwt({ ...claims }, await this.keys.signingKey());
      this.readers.set(cacheKey, { token, renewAt: Date.now() + TOKEN_REUSE_MS });
      if (this.readers.size > 1000) this.readers.delete(this.readers.keys().next().value!);
    }
    return new MemoryStorage(this.storage.withToken(token), this.baseUrl, token);
  }

  /** Read and write access to one share root, as `author`: a memory file's change is theirs. Not cached. */
  async writer(workspaceId: string, rootId: string, author: MemoryAuthor): Promise<MemoryStorage> {
    const claims = accessTokenClaims({
      userId: author.userId,
      name: author.name,
      workspaceId,
      roots: { [rootId]: ['list', 'read', 'write'] },
      agent: author.agent,
      runId: author.runId ?? null,
      jti: randomUUID(),
    });
    const token = signJwt({ ...claims }, await this.keys.signingKey());
    return new MemoryStorage(this.storage.withToken(token), this.baseUrl, token);
  }
}
