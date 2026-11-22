import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import type { Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { callAuthAsCaller } from '../../auth/lib/auth-call.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { withWorkspaceProvisioning } from '../../auth/lib/provisioning.js';
import { conflict, forbidden } from '../../common/lib/errors.js';
import { StorageInternalClient } from '../../storage/services/storage-internal.client.js';
import { GENERAL_TEAM_NAME } from '../../teams/lib/team-colors.js';
import { Member } from '../../members/entities/member.entity.js';
import { Workspace } from '../entities/workspace.entity.js';
import { primaryRole, WorkspaceAccessService } from './workspace-access.service.js';
import type { CreateWorkspaceDto, UpdateWorkspaceDto, WorkspaceDto, WorkspaceSummaryDto } from '../dto/workspaces.dto.js';
import { slugify, withSuffix } from '../lib/slug.js';

@Injectable()
export class WorkspacesService {
  private readonly logger = new Logger(WorkspacesService.name);

  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @InjectRepository(Workspace) private readonly workspaces: Repository<Workspace>,
    @InjectRepository(Member) private readonly members: Repository<Member>,
    private readonly access: WorkspaceAccessService,
    private readonly storage: StorageInternalClient,
  ) {}

  /**
   * Creates a workspace: its storage workspace and General folder first, then the Better Auth
   * organization with the same id (its default team is General, on that folder). Better Auth
   * makes it the session's active workspace.
   */
  async create(req: Request, res: Response, actor: Actor, input: CreateWorkspaceDto): Promise<WorkspaceDto> {
    if (actor.apiKey) throw forbidden('An API key belongs to one workspace. Sign in to create a workspace.');
    const name = input.name;
    let slug = input.slug;
    if (slug) {
      if (await this.workspaces.existsBy({ slug })) throw conflict(`The slug "${slug}" is taken.`);
    } else {
      slug = await this.availableSlug(name);
    }

    const workspaceId = randomUUID();
    const generalRootId = randomUUID();
    await this.storage.createWorkspace(workspaceId, name);
    await this.storage.createRoot(workspaceId, {
      rootId: generalRootId,
      name: GENERAL_TEAM_NAME,
      by: { userId: actor.userId, name: displayName(actor), agent: null },
    });

    try {
      const created = await withWorkspaceProvisioning({ workspaceId, generalRootId }, () =>
        callAuthAsCaller(req, res, (headers) =>
          this.auth.api.createOrganization({ headers, body: { name, slug }, returnHeaders: true }),
        ),
      );
      return { id: created.id, name: created.name, slug: created.slug, role: 'owner', plan: null, createdAt: created.createdAt };
    } catch (error) {
      // The storage workspace stays behind, empty; creating it again is harmless.
      this.logger.warn(`Workspace ${workspaceId} was created in storage but not here: ${String(error)}`);
      throw error;
    }
  }

  async get(actor: Actor, workspaceId: string): Promise<WorkspaceDto> {
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    return { id: workspace.id, name: workspace.name, slug: workspace.slug, role, plan: null, createdAt: workspace.createdAt };
  }

  /** Renames a workspace or changes its slug (owners and admins). */
  async update(actor: Actor, workspaceId: string, input: UpdateWorkspaceDto): Promise<WorkspaceDto> {
    const { workspace, role } = await this.access.requireAdmin(actor, workspaceId, 'change the workspace');
    const changes: Partial<Pick<Workspace, 'name' | 'slug'>> = {};
    if (input.name !== undefined && input.name !== workspace.name) changes.name = input.name;
    if (input.slug !== undefined && input.slug !== workspace.slug) {
      const taken = await this.workspaces.findOneBy({ slug: input.slug });
      if (taken && taken.id !== workspace.id) throw conflict(`The slug "${input.slug}" is taken.`);
      changes.slug = input.slug;
    }
    if (Object.keys(changes).length) {
      try {
        await this.workspaces.update({ id: workspace.id }, changes);
      } catch (error) {
        if ((error as { driverError?: { code?: string } }).driverError?.code === '23505') {
          throw conflict(`The slug "${input.slug}" is taken.`);
        }
        throw error;
      }
    }
    const updated = { ...workspace, ...changes };
    return { id: updated.id, name: updated.name, slug: updated.slug, role, plan: null, createdAt: updated.createdAt };
  }

  /** The caller's workspaces (only the key's workspace for an API key), oldest membership first. */
  async listForActor(actor: Actor): Promise<WorkspaceSummaryDto[]> {
    const rows = await this.members.find({
      where: { userId: actor.userId, ...(actor.apiKey ? { workspaceId: actor.apiKey.workspaceId } : {}) },
      relations: { workspace: true },
      order: { createdAt: 'ASC' },
    });
    return rows
      .filter((row) => row.workspace)
      .map((row) => ({
        id: row.workspace!.id,
        name: row.workspace!.name,
        slug: row.workspace!.slug,
        role: primaryRole(row.role),
        // No billing yet.
        plan: null,
      }));
  }

  private async availableSlug(name: string): Promise<string> {
    const base = slugify(name);
    if (!(await this.workspaces.existsBy({ slug: base }))) return base;
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = withSuffix(base);
      if (!(await this.workspaces.existsBy({ slug: candidate }))) return candidate;
    }
    return `${base.slice(0, 39)}-${randomUUID().slice(0, 8)}`;
  }
}
