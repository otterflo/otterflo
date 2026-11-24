import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, emailUnverified, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { DomainJoinDto, JoinableDto, JoinedDto } from '../dto/onboarding-views.dto.js';
import { WorkspaceDomainJoin } from '../entities/workspace-domain-join.entity.js';
import { emailDomain, isPublicEmailDomain } from '../lib/public-email-domains.js';
import { OnboardingViewerService, type Viewer } from './onboarding-viewer.service.js';

/** The company domain of a verified address, or why there is none. */
export function companyDomainOf(viewer: Viewer): { domain: string | null; reason: string | null } {
  const domain = emailDomain(viewer.email);
  if (!domain) return { domain: null, reason: 'Your address has no domain.' };
  if (isPublicEmailDomain(domain)) return { domain: null, reason: `${domain} is a personal email domain: anyone can have an address there.` };
  if (!viewer.emailVerified) return { domain: null, reason: 'Verify your email address first.' };
  return { domain, reason: null };
}

/**
 * Domain join (contracts/onboarding.md, "Domain join"): people with a verified address on a
 * workspace's own domain may join it as members while its owners and admins keep it on. Every
 * check is made again when someone joins.
 */
@Injectable()
export class DomainJoinService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(WorkspaceDomainJoin) private readonly settings: Repository<WorkspaceDomainJoin>,
    private readonly access: WorkspaceAccessService,
    private readonly viewers: OnboardingViewerService,
  ) {}

  async get(actor: Actor, workspaceId: string): Promise<DomainJoinDto> {
    if (actor.apiKey) throw forbidden('Domain join is managed by a signed-in person, not an API key.');
    await this.access.requireAdmin(actor, workspaceId, 'manage domain join');
    return this.view(workspaceId, await this.viewers.fromActor(actor));
  }

  /**
   * Turns domain join on (for the caller's own verified, non-personal email domain) or off. Off
   * stops new joins at once; the joins made stay recorded.
   */
  async put(actor: Actor, workspaceId: string, enabled: boolean): Promise<DomainJoinDto> {
    if (actor.apiKey) throw forbidden('Domain join is managed by a signed-in person, not an API key.');
    await this.access.requireAdmin(actor, workspaceId, 'manage domain join');
    const viewer = await this.viewers.fromActor(actor);
    if (enabled) {
      if (!viewer.emailVerified) throw emailUnverified('Verify your email address first: domain join uses your address’s domain.');
      const { domain, reason } = companyDomainOf(viewer);
      if (!domain) throw invalid(reason ?? 'Your address has no company domain.');
      await this.settings.upsert(
        { workspaceId, domain, enabled: true, enabledBy: viewer.userId, enabledAt: new Date() },
        ['workspaceId'],
      );
    } else {
      await this.settings.update({ workspaceId }, { enabled: false });
    }
    return this.view(workspaceId, viewer);
  }

  /** The workspaces with domain join on for the caller's verified domain that they aren't in. */
  async joinable(actor: Actor): Promise<JoinableDto> {
    if (actor.apiKey) throw forbidden('Joining workspaces is for a signed-in person, not an API key.');
    const viewer = await this.viewers.fromActor(actor);
    const { domain } = companyDomainOf(viewer);
    if (!domain) return { domain: null, workspaces: [] };
    const rows = (await this.dataSource.query(
      `SELECT w."id", w."name", w."slug",
              (SELECT count(*)::int FROM "workspace_members" c WHERE c."workspace_id" = w."id") AS "members"
       FROM "workspace_domain_join" d JOIN "workspaces" w ON w."id" = d."workspace_id"
       WHERE d."enabled" AND d."domain" = $1
         AND NOT EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = w."id" AND m."user_id" = $2)
         AND NOT EXISTS (SELECT 1 FROM "workspace_join_blocks" b WHERE b."workspace_id" = w."id" AND b."user_id" = $2)
       ORDER BY w."name" LIMIT 20`,
      [domain, viewer.userId],
    )) as Array<{ id: string; name: string; slug: string; members: number }>;
    return { domain, workspaces: rows };
  }

  /**
   * Joins a workspace by its join domain, as a member in General only. Re-checks everything now:
   * the address verified, its domain exactly the workspace's, the switch on. Anything else is 404,
   * so a stranger learns nothing about the workspace.
   */
  async join(actor: Actor, workspaceId: string): Promise<JoinedDto> {
    if (actor.apiKey) throw forbidden('Join a workspace signed in, not with an API key.');
    const viewer = await this.viewers.fromActor(actor);
    if (!viewer.emailVerified) throw emailUnverified();
    const missing = notFound('Workspace not found.');
    if (!isUuid(workspaceId)) throw missing;
    const domain = emailDomain(viewer.email);
    if (!domain || isPublicEmailDomain(domain)) throw missing;
    return this.dataSource.transaction(async (tx) => {
      // Locked, so a switch turned off at the same moment wins. Someone an owner or admin removed
      // stays out until they are invited again, with the same 404 as any workspace they can't join.
      const rows = (await tx.query(
        `SELECT w."id", w."name", w."slug" FROM "workspace_domain_join" d JOIN "workspaces" w ON w."id" = d."workspace_id"
         WHERE d."workspace_id" = $1 AND d."enabled" AND d."domain" = $2
           AND NOT EXISTS (SELECT 1 FROM "workspace_join_blocks" b WHERE b."workspace_id" = d."workspace_id" AND b."user_id" = $3)
         FOR SHARE OF d`,
        [workspaceId, domain, viewer.userId],
      )) as Array<{ id: string; name: string; slug: string }>;
      const workspace = rows[0];
      if (!workspace) throw missing;
      const inserted = (await tx.query(
        `INSERT INTO "workspace_members" ("workspace_id", "user_id", "role") VALUES ($1, $2, 'member')
         ON CONFLICT ("workspace_id", "user_id") DO NOTHING RETURNING "id"`,
        [workspaceId, viewer.userId],
      )) as Array<{ id: string }>;
      if (!inserted.length) throw conflict('You are in this workspace already.');
      await tx.query(`INSERT INTO "workspace_domain_joins" ("workspace_id", "user_id", "domain") VALUES ($1, $2, $3)`, [workspaceId, viewer.userId, domain]);
      return { id: workspace.id, name: workspace.name, slug: workspace.slug, role: 'member' as const };
    });
  }

  private async view(workspaceId: string, viewer: Viewer): Promise<DomainJoinDto> {
    const [setting, joins] = await Promise.all([
      this.settings.findOne({ where: { workspaceId }, relations: { enabler: true } }),
      this.dataSource.query(
        `SELECT j."user_id" AS "userId", u."name", u."email", j."joined_at" AS "joinedAt"
         FROM "workspace_domain_joins" j JOIN "users" u ON u."id" = j."user_id"
         WHERE j."workspace_id" = $1 ORDER BY j."joined_at" DESC LIMIT 200`,
        [workspaceId],
      ) as Promise<Array<{ userId: string; name: string; email: string; joinedAt: Date }>>,
    ]);
    const { domain, reason } = companyDomainOf(viewer);
    return {
      domain: setting?.domain ?? domain,
      enabled: setting?.enabled ?? false,
      available: !!domain,
      reason,
      enabledBy: setting?.enabledBy ? { userId: setting.enabledBy, name: setting.enabler?.name || setting.enabler?.email || 'Former member' } : null,
      enabledAt: setting?.enabledAt ?? null,
      joins: joins.map((join) => ({ ...join, name: join.name || join.email })),
    };
  }
}
