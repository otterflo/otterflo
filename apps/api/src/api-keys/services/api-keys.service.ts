import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { fromAuthError } from '../../auth/lib/auth-call.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { ApiKeyDto, ApiKeyScope, CreatedApiKeyDto } from '../dto/api-keys.dto.js';
import { ApiKey } from '../entities/api-key.entity.js';

/** The workspace a key belongs to, from its JSON metadata. */
export function keyWorkspaceId(metadata: string | null): string | null {
  if (!metadata) return null;
  try {
    let parsed: unknown = JSON.parse(metadata);
    // Older Better Auth versions stored metadata stringified twice.
    if (typeof parsed === 'string') parsed = JSON.parse(parsed);
    const workspaceId = (parsed as { workspaceId?: unknown } | null)?.workspaceId;
    return isUuid(workspaceId) ? workspaceId : null;
  } catch {
    return null;
  }
}

/** Workspace ids are UUIDs, the same in any letter case. */
const sameWorkspace = (a: string | null, b: string) => !!a && a.toLowerCase() === b.toLowerCase();

const toDto = (key: ApiKey): ApiKeyDto => ({
  id: key.id,
  name: key.name ?? 'API key',
  start: key.start,
  createdAt: key.createdAt,
  lastUsedAt: key.lastRequest,
  lastUsedBy: key.lastUsedBy ? { id: key.lastUsedBy.id, name: key.lastUsedBy.name } : null,
  createdBy: { userId: key.referenceId, name: key.user ? displayName(key.user) : 'Former member' },
});

/**
 * Workspace API keys (Better Auth API key plugin). Each key acts as the person who made it,
 * in one workspace, and works only while they are still a member of it. Owners and admins see
 * and revoke everyone's keys; members, their own. Secrets are never returned.
 */
@Injectable()
export class ApiKeysService {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @InjectRepository(ApiKey) private readonly keys: Repository<ApiKey>,
    private readonly access: WorkspaceAccessService,
  ) {}

  /**
   * The caller's keys for a workspace, or with `all` (owners and admins) everyone's, newest first.
   * Only members' keys: removing someone deletes theirs, and a key whose owner left doesn't work.
   */
  async list(actor: Actor, workspaceId: string, scope: ApiKeyScope = 'mine'): Promise<ApiKeyDto[]> {
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    let keys: ApiKey[];
    if (scope === 'all') {
      if (role === 'member') throw forbidden("Only owners and admins can see everyone's API keys.");
      // The id in the metadata text narrows the search; keyWorkspaceId() below is exact.
      keys = await this.keys
        .createQueryBuilder('k')
        .leftJoinAndSelect('k.user', 'u')
        .where('k.metadata ILIKE :pattern', { pattern: `%${workspace.id}%` })
        .andWhere(`EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = :workspaceId AND m."user_id" = "k"."reference_id")`, {
          workspaceId: workspace.id,
        })
        .orderBy('k.createdAt', 'DESC')
        .getMany();
    } else {
      keys = await this.keys.find({ where: { referenceId: actor.userId }, relations: { user: true }, order: { createdAt: 'DESC' } });
    }
    return keys.filter((key) => sameWorkspace(keyWorkspaceId(key.metadata), workspace.id)).map(toDto);
  }

  async create(actor: Actor, workspaceId: string, name: string): Promise<CreatedApiKeyDto> {
    await this.access.membership(actor, workspaceId);
    if (actor.apiKey) throw forbidden('API keys can only be created by a signed-in person.');
    try {
      // A trusted server call: the key is created for the caller, tagged with the workspace.
      const created = await this.auth.api.createApiKey({
        body: { name, userId: actor.userId, metadata: { workspaceId } },
      });
      return { id: created.id, name: created.name ?? name, key: created.key, createdAt: created.createdAt };
    } catch (error) {
      throw fromAuthError(error);
    }
  }

  /** Deletes one of the caller's keys, or for owners and admins anyone's key in the workspace. */
  async remove(actor: Actor, workspaceId: string, keyId: string): Promise<void> {
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    if (actor.apiKey) throw forbidden('API keys can only be deleted by a signed-in person.');
    const key = isUuid(keyId) ? await this.keys.findOneBy({ id: keyId }) : null;
    // Members don't learn whether someone else's key exists.
    const allowed = key?.referenceId === actor.userId || role !== 'member';
    if (!key || !allowed || !sameWorkspace(keyWorkspaceId(key.metadata), workspace.id)) throw notFound('API key not found.');
    await this.keys.delete({ id: key.id });
  }
}
