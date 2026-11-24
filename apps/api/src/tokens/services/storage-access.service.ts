import { Injectable } from '@nestjs/common';
import { type Actor, actorAgent, displayName } from '../../auth/lib/actor.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { TeamsService } from '../../teams/services/teams.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { type ActingAgent, type RootGrants, rootGrants } from '../lib/access-token.js';
import { AccessTokensService } from './access-tokens.service.js';

export interface StorageAccess {
  token: string;
  expiresAt: Date;
  storageUrl: string;
  roots: RootGrants;
}

/** The grants for `onlyRoots` alone, of the ones in `grants` ("*" reaches every root). */
export function narrowGrants(grants: RootGrants, onlyRoots: string[]): RootGrants {
  const narrowed: RootGrants = {};
  for (const rootId of onlyRoots) {
    const actions = grants[rootId] ?? grants['*'];
    if (actions?.length) narrowed[rootId] = [...actions];
  }
  return narrowed;
}

/** Issues storage access tokens with the roots the caller's role allows. */
@Injectable()
export class StorageAccessService {
  private readonly storageUrl: string;

  constructor(
    private readonly access: WorkspaceAccessService,
    private readonly teams: TeamsService,
    private readonly tokens: AccessTokensService,
    @InjectEnv() env: Env,
  ) {
    this.storageUrl = env.STORAGE_PUBLIC_URL;
  }

  /**
   * A token for `actor` in a workspace. `agent` is the agent acting for the person (MCP);
   * requests made with an API key are otherwise attributed to the key. `onlyRoots` narrows the
   * token to those share roots, of the ones the person can reach (an agent run's folder).
   * `runId` is the agent run the token is for, so the storage service records it on every change
   * made with it (contracts/access-token.md, `run`); a run token's actor gives its run without it.
   */
  async issue(
    actor: Actor,
    workspaceId: string,
    agent?: ActingAgent,
    options: { onlyRoots?: string[]; runId?: string } = {},
  ): Promise<StorageAccess> {
    const { role } = await this.access.membership(actor, workspaceId);
    const rootIds = role === 'member' ? await this.teams.memberRootIds(workspaceId, actor.userId) : [];
    const roots = options.onlyRoots ? narrowGrants(rootGrants(role, rootIds), options.onlyRoots) : rootGrants(role, rootIds);
    const { token, expiresAt } = await this.tokens.mint({
      userId: actor.userId,
      name: displayName(actor),
      workspaceId,
      roots,
      agent: agent ?? actorAgent(actor),
      runId: options.runId ?? actor.run?.id ?? null,
    });
    return { token, expiresAt, storageUrl: this.storageUrl, roots };
  }
}
