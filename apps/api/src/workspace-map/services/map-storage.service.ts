import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { StoragePublicClient, type StorageSession } from '../../storage/services/storage-public.client.js';
import { accessTokenClaims, type RootGrants } from '../../tokens/lib/access-token.js';
import { signJwt } from '../../tokens/lib/jwt.js';
import { SigningKeysService } from '../../tokens/services/signing-keys.service.js';

/**
 * The map reads the tree and folder notes with its own token, as search's index does
 * (src/search/services/search-storage.service.ts): every root, list and read only. It never
 * changes anything, and what it reads is filtered per person before anyone sees it.
 */
export const WORKSPACE_MAP_READER = { userId: 'otterflo-workspace-map', name: 'Otterflo workspace map' } as const;
const EVERY_ROOT: RootGrants = { '*': ['list', 'read'] };
/** Tokens are reused until this long before they expire. */
const TOKEN_REUSE_MS = 8 * 60_000;
const MAX_TOKENS = 1_000;

@Injectable()
export class WorkspaceMapStorage {
  private readonly tokens = new Map<string, { token: string; renewAt: number }>();

  constructor(
    private readonly storage: StoragePublicClient,
    private readonly keys: SigningKeysService,
  ) {}

  async forMap(workspaceId: string): Promise<StorageSession> {
    const cached = this.tokens.get(workspaceId);
    let token = cached && cached.renewAt > Date.now() ? cached.token : null;
    if (!token) {
      const claims = accessTokenClaims({
        userId: WORKSPACE_MAP_READER.userId,
        name: WORKSPACE_MAP_READER.name,
        workspaceId,
        roots: EVERY_ROOT,
        jti: randomUUID(),
      });
      token = signJwt({ ...claims }, await this.keys.signingKey());
      this.tokens.delete(workspaceId);
      this.tokens.set(workspaceId, { token, renewAt: Date.now() + TOKEN_REUSE_MS });
      if (this.tokens.size > MAX_TOKENS) this.tokens.delete(this.tokens.keys().next().value!);
    }
    return this.storage.withToken(token);
  }
}
