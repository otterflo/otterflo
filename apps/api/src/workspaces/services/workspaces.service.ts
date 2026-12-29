import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import type { EntityManager, Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { callAuthAsCaller } from '../../auth/lib/auth-call.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { withWorkspaceProvisioning } from '../../auth/lib/provisioning.js';
import { AppError, conflict, forbidden, invalid } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { StorageInternalClient } from '../../storage/services/storage-internal.client.js';
import { GENERAL_TEAM_NAME } from '../../teams/lib/team-colors.js';
import { Member } from '../../members/entities/member.entity.js';
import { Workspace } from '../entities/workspace.entity.js';
import { WorkspaceSlug } from '../entities/workspace-slug.entity.js';
import { SuspensionGate } from './suspension-gate.service.js';
import { primaryRole, WorkspaceAccessService } from './workspace-access.service.js';
import type { CreateWorkspaceDto, UpdateWorkspaceDto, WorkspaceDto, WorkspaceSummaryDto } from '../dto/workspaces.dto.js';
import { isReservedSlug, SLUG_RULES_MESSAGE, type SlugProblem, slugProblem, slugify, withSuffix } from '../lib/slug.js';
import { workspaceLimitMessage, workspacesPerPersonOf } from '../lib/workspace-limits.js';

/**
 * Whether a database error is a unique violation (23505): a slug another workspace has or had,
 * refused by the `workspaces_slug_history` trigger, or a current one taken at the same moment.
 * TypeORM wraps the driver's error; Better Auth passes it on as it is, or as its cause.
 */
export function isUniqueViolation(error: unknown): boolean {
  const codes = [error, (error as { driverError?: unknown })?.driverError, (error as { cause?: unknown })?.cause].map(
    (value) => (value && typeof value === 'object' ? (value as { code?: unknown }).code : undefined),
  );
  return codes.includes('23505');
}

/** The contract's error for a slug a workspace can't take. */
export function slugError(slug: string, problem: SlugProblem) {
  if (problem === 'invalid') return invalid(SLUG_RULES_MESSAGE);
  if (problem === 'reserved') return invalid(`That address is reserved: "${slug}" can't be a workspace's address.`);
  return conflict(`The address "${slug}" is taken.`);
}

export type WorkspaceChanges = Partial<Pick<Workspace, 'name' | 'slug'>>;

@Injectable()
export class WorkspacesService {
  private readonly logger = new Logger(WorkspacesService.name);

  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @InjectRepository(Workspace) private readonly workspaces: Repository<Workspace>,
    @InjectRepository(Member) private readonly members: Repository<Member>,
    @InjectRepository(WorkspaceSlug) private readonly slugs: Repository<WorkspaceSlug>,
    private readonly access: WorkspaceAccessService,
    private readonly storage: StorageInternalClient,
    @InjectEnv() private readonly env: Env,
    private readonly suspensions: SuspensionGate,
  ) {}

  /** `suspended` for a workspace's DTO. */
  private async suspendedOf(workspaceId: string): Promise<{ since: Date } | null> {
    const since = (await this.suspensions.suspendedSince([workspaceId])).get(workspaceId);
    return since ? { since } : null;
  }

  /**
   * Each workspace's avatar URL and brand color, set in onboarding (`workspace_branding`,
   * contracts/onboarding.md). The URL is the API's own avatar route, with a version so a new logo
   * isn't cached as the old one.
   */
  private async brands(workspaceIds: string[]): Promise<Map<string, { logo: string | null; color: string | null }>> {
    const found = new Map<string, { logo: string | null; color: string | null }>();
    if (!workspaceIds.length) return found;
    const rows: Array<{ workspace_id: string; has_logo: boolean; color: string | null; version: string }> = await this.workspaces.query(
      `SELECT "workspace_id", "avatar_node_id" IS NOT NULL AS "has_logo", "colors"->>0 AS "color",
              floor(extract(epoch FROM "updated_at") * 1000)::bigint::text AS "version"
       FROM "workspace_branding" WHERE "workspace_id" = ANY($1::uuid[])`,
      [workspaceIds],
    );
    for (const row of rows) {
      found.set(row.workspace_id, {
        logo: row.has_logo ? `${this.env.API_PUBLIC_URL}/v1/workspaces/${row.workspace_id}/avatar?v=${row.version}` : null,
        color: row.color && /^#[0-9A-Fa-f]{6}$/.test(row.color) ? row.color.toUpperCase() : null,
      });
    }
    return found;
  }

  private async brandOf(workspaceId: string): Promise<{ logo: string | null; color: string | null }> {
    return (await this.brands([workspaceId])).get(workspaceId) ?? { logo: null, color: null };
  }

  /**
   * Creates a workspace: its storage workspace and General folder first, then the Better Auth
   * organization with the same id (its default team is General, on that folder). Better Auth
   * makes it the session's active workspace.
   */
  async create(req: Request, res: Response, actor: Actor, input: CreateWorkspaceDto): Promise<WorkspaceDto> {
    if (actor.apiKey) throw forbidden('An API key belongs to one workspace. Sign in to create a workspace.');
    const limit = workspacesPerPersonOf(this.env);
    if (limit === null) return this.createUnlimited(req, res, actor, input);
    // One at a time per person, so two at once can't both pass the count (WORKSPACES_PER_PERSON).
    const runner = this.members.manager.connection.createQueryRunner();
    await runner.connect();
    const lock = `otterflo:workspaces-per-person:${actor.userId}`;
    try {
      await runner.query(`SELECT pg_advisory_lock(hashtextextended($1, 0))`, [lock]);
      const rows: Array<{ count: number }> = await runner.query(
        `SELECT count(*)::int AS "count" FROM "workspace_members" WHERE "user_id" = $1 AND "role" LIKE '%owner%'`,
        [actor.userId],
      );
      if ((rows[0]?.count ?? 0) >= limit) throw new AppError('forbidden', workspaceLimitMessage(limit), 403, { reason: 'workspace_limit', limit });
      return await this.createUnlimited(req, res, actor, input);
    } finally {
      await runner.query(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [lock]).catch(() => undefined);
      await runner.release();
    }
  }

  private async createUnlimited(req: Request, res: Response, actor: Actor, input: CreateWorkspaceDto): Promise<WorkspaceDto> {
    const name = input.name;
    let slug = input.slug;
    if (slug) {
      await this.assertSlugFree(slug, null);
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
      return { id: created.id, name: created.name, slug: created.slug, role: 'owner', plan: null, logo: null, color: null, suspended: null, createdAt: created.createdAt };
    } catch (error) {
      // The storage workspace stays behind, empty; creating it again is harmless.
      this.logger.warn(`Workspace ${workspaceId} was created in storage but not here: ${String(error)}`);
      // Another workspace took the slug at the same moment, now or before (the database refuses it).
      if (isUniqueViolation(error)) throw slugError(slug, 'taken');
      throw error;
    }
  }

  async get(actor: Actor, workspaceId: string): Promise<WorkspaceDto> {
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    return {
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
      role,
      plan: null,
      ...(await this.brandOf(workspace.id)),
      suspended: await this.suspendedOf(workspace.id),
      createdAt: workspace.createdAt,
    };
  }

  /** Renames a workspace or changes its slug (owners and admins). */
  async update(actor: Actor, workspaceId: string, input: UpdateWorkspaceDto): Promise<WorkspaceDto> {
    const { workspace, role } = await this.access.requireAdmin(actor, workspaceId, 'change the workspace');
    const changes = await this.changesOf(workspace, input);
    await this.writeChanges(workspace.id, changes);
    const updated = { ...workspace, ...changes };
    return {
      id: updated.id,
      name: updated.name,
      slug: updated.slug,
      role,
      plan: null,
      ...(await this.brandOf(updated.id)),
      suspended: await this.suspendedOf(updated.id),
      createdAt: updated.createdAt,
    };
  }

  /** What of `input` differs from the workspace's name and slug, the slug checked: 400 or 409 when the workspace can't take it. */
  async changesOf(workspace: Pick<Workspace, 'id' | 'name' | 'slug'>, input: UpdateWorkspaceDto): Promise<WorkspaceChanges> {
    const changes: WorkspaceChanges = {};
    if (input.name !== undefined && input.name !== workspace.name) changes.name = input.name;
    // The old slug stays the workspace's (the `workspaces_slug_history` trigger keeps it), so its
    // links keep working and it can be taken back.
    if (input.slug !== undefined && input.slug !== workspace.slug) {
      await this.assertSlugFree(input.slug, workspace.id);
      changes.slug = input.slug;
    }
    return changes;
  }

  /**
   * Writes changes of a workspace's row, for a caller who has checked who may make them; in
   * `manager`'s transaction when one is given. 409 when another workspace took the slug meanwhile.
   */
  async writeChanges(workspaceId: string, changes: WorkspaceChanges & Partial<Pick<Workspace, 'logo'>>, manager: EntityManager = this.workspaces.manager): Promise<void> {
    if (!Object.keys(changes).length) return;
    try {
      await manager.getRepository(Workspace).update({ id: workspaceId }, changes);
    } catch (error) {
      if (changes.slug && isUniqueViolation(error)) throw slugError(changes.slug, 'taken');
      throw error;
    }
  }

  /** The caller's workspaces (only the key's workspace for an API key), oldest membership first. */
  async listForActor(actor: Actor): Promise<WorkspaceSummaryDto[]> {
    const rows = await this.members.find({
      where: { userId: actor.userId, ...(actor.apiKey ? { workspaceId: actor.apiKey.workspaceId } : {}) },
      relations: { workspace: true },
      order: { createdAt: 'ASC' },
    });
    return this.summaries(rows);
  }

  /** One workspace as `GET /v1/me` lists it, for a member of it; null for anyone else. */
  async summaryFor(userId: string, workspaceId: string): Promise<WorkspaceSummaryDto | null> {
    const row = await this.members.findOne({ where: { userId, workspaceId }, relations: { workspace: true } });
    return row ? ((await this.summaries([row]))[0] ?? null) : null;
  }

  private async summaries(rows: Member[]): Promise<WorkspaceSummaryDto[]> {
    const present = rows.filter((row) => row.workspace);
    const ids = present.map((row) => row.workspace!.id);
    const [brands, suspended] = await Promise.all([this.brands(ids), this.suspensions.suspendedSince(ids)]);
    return present.map((row) => ({
      id: row.workspace!.id,
      name: row.workspace!.name,
      slug: row.workspace!.slug,
      role: primaryRole(row.role),
      // No billing yet.
      plan: null,
      ...(brands.get(row.workspace!.id) ?? { logo: null, color: null }),
      lastActiveAt: row.lastActiveAt ?? null,
      suspended: suspended.has(row.workspace!.id) ? { since: suspended.get(row.workspace!.id)! } : null,
    }));
  }

  /** The workspace that has or had `slug` (`workspace_slugs`), or null. */
  async slugHolder(slug: string): Promise<string | null> {
    return (await this.slugs.findOneBy({ slug }))?.workspaceId ?? null;
  }

  /**
   * Why workspace `workspaceId` (null: a new one) can't take `slug`, or null when it can
   * (contracts/product-api.md, "Workspace addresses"): the rules, reserved slugs, and slugs
   * another workspace has or had. Its own slugs, now or before, are its to take.
   */
  async slugProblemFor(slug: string, workspaceId: string | null): Promise<SlugProblem | null> {
    const rules = slugProblem(slug, null, null);
    if (rules === 'invalid') return rules;
    return slugProblem(slug, await this.slugHolder(slug), workspaceId);
  }

  /** Throws the contract's error (400, 409) when workspace `workspaceId` (null: a new one) can't take `slug`. */
  async assertSlugFree(slug: string, workspaceId: string | null): Promise<void> {
    const problem = await this.slugProblemFor(slug, workspaceId);
    if (problem) throw slugError(slug, problem);
  }

  /** A slug made from a name that no workspace has or had and that isn't reserved. */
  private async availableSlug(name: string): Promise<string> {
    const base = slugify(name);
    if (!isReservedSlug(base) && !(await this.slugHolder(base))) return base;
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = withSuffix(base);
      if (!(await this.slugHolder(candidate))) return candidate;
    }
    return `${base.slice(0, 39).replace(/-+$/, '')}-${randomUUID().slice(0, 8)}`;
  }
}
