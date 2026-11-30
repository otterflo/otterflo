import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { StoragePublicClient, type StorageSession } from '../../storage/services/storage-public.client.js';
import { accessTokenClaims, type RootGrants } from '../../tokens/lib/access-token.js';
import { signJwt } from '../../tokens/lib/jwt.js';
import { SigningKeysService } from '../../tokens/services/signing-keys.service.js';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';

/** The index reads files with its own token: every root, list and read only. It never changes anything. */
export const SEARCH_INDEX_READER = { userId: 'otterflo-search-index', name: 'Otterflo search index' } as const;
const EVERY_ROOT: RootGrants = { '*': ['list', 'read'] };
/** Tokens are reused until this long before they expire. */
const TOKEN_REUSE_MS = 8 * 60_000;
const MAX_TOKENS = 1_000;

/** The storage service as the search index: read only, to every root or to one team folder. */
@Injectable()
export class SearchStorageService {
  private readonly tokens = new Map<string, { token: string; renewAt: number }>();

  constructor(
    private readonly storage: StoragePublicClient,
    private readonly keys: SigningKeysService,
    @InjectEnv() private readonly env: Env,
  ) {}

  /** Where the storage service answers, server to server. */
  get baseUrl(): string {
    return this.env.STORAGE_INTERNAL_URL;
  }

  async forIndex(workspaceId: string, given?: string): Promise<StorageSession> {
    // Never a private root (a chat's files): the search index holds the workspace's folders only.
    const rootId = given && !isPrivateRootId(given) ? given : undefined;
    const key = `${workspaceId}:${rootId ?? '*'}`;
    const cached = this.tokens.get(key);
    let token = cached && cached.renewAt > Date.now() ? cached.token : null;
    if (!token) {
      const claims = accessTokenClaims({
        userId: SEARCH_INDEX_READER.userId,
        name: SEARCH_INDEX_READER.name,
        workspaceId,
        roots: rootId ? { [rootId]: ['list', 'read'] } : EVERY_ROOT,
        jti: randomUUID(),
      });
      token = signJwt({ ...claims }, await this.keys.signingKey());
      this.tokens.delete(key);
      this.tokens.set(key, { token, renewAt: Date.now() + TOKEN_REUSE_MS });
      if (this.tokens.size > MAX_TOKENS) this.tokens.delete(this.tokens.keys().next().value!);
    }
    return this.storage.withToken(token);
  }
}
