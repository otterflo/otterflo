import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { rateLimited, unauthorized } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { Actor } from '../lib/actor.js';
import type { Auth } from '../lib/auth.options.js';
import { AUTH } from '../lib/auth.tokens.js';
import { User } from '../../users/entities/user.entity.js';
import { RUN_TOKEN_PREFIX } from '../lib/run-token.js';
import { RunTokensService } from './run-tokens.service.js';

const RATE_LIMIT_CODES = new Set(['RATE_LIMITED', 'USAGE_EXCEEDED']);

/** Authenticates `Authorization: Bearer ofk_…` workspace API keys. */
@Injectable()
export class ApiKeyAuthService {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly runTokens: RunTokensService,
  ) {}

  /** An MCP credential: a workspace API key, or a run token (`ofr_…`) minted for an agent run. */
  authenticateMcp(credential: string): Promise<Actor> {
    return credential.startsWith(RUN_TOKEN_PREFIX) ? this.runTokens.authenticate(credential) : this.authenticate(credential);
  }

  /** The person a key acts as, in the key's workspace. Workspace membership is checked by callers. */
  async authenticate(key: string): Promise<Actor> {
    const result = await this.auth.api.verifyApiKey({ body: { key } });
    if (!result.valid || !result.key) {
      if (result.error?.code && RATE_LIMIT_CODES.has(String(result.error.code))) {
        throw rateLimited('This API key made too many requests. Try again in a minute.');
      }
      throw unauthorized('This API key is not valid. It may have been deleted.');
    }
    const workspaceId = (result.key.metadata as { workspaceId?: unknown } | null)?.workspaceId;
    if (!isUuid(workspaceId)) throw unauthorized('This API key is not linked to a workspace.');
    const user = await this.users.findOneBy({ id: result.key.referenceId });
    if (!user) throw unauthorized('This API key is not valid.');
    return {
      userId: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
      apiKey: { id: result.key.id, name: result.key.name || 'API key', workspaceId },
      activeWorkspaceId: workspaceId,
    };
  }
}
