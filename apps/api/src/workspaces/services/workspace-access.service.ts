import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { Member } from '../../members/entities/member.entity.js';
import type { Workspace } from '../entities/workspace.entity.js';

export interface Membership {
  workspace: Workspace;
  role: WorkspaceRole;
}

/** A member's role string ("admin" or "admin,member") as the strongest of owner, admin, member. */
export function primaryRole(role: string | null | undefined): WorkspaceRole {
  const roles = (role ?? '').split(',').map((r) => r.trim());
  if (roles.includes('owner')) return 'owner';
  if (roles.includes('admin')) return 'admin';
  return 'member';
}

/**
 * How long one request reuses a membership it read. Long enough for the checks of one request
 * (the controller's, the storage token's, the task tools'); short enough that a call an MCP
 * agent holds for an approval reads it again when it goes on.
 */
const MEMO_MS = 2_000;

/**
 * Who may do what in a workspace. A workspace the caller isn't in answers 404, so its
 * existence isn't revealed; an API key only reaches its own workspace.
 */
@Injectable()
export class WorkspaceAccessService {
  /** Memberships read for one request's actor (a new object per request), by workspace. */
  private readonly memo = new WeakMap<Actor, Map<string, { at: number; membership: Promise<Membership> }>>();

  constructor(@InjectRepository(Member) private readonly members: Repository<Member>) {}

  async membership(actor: Actor, workspaceId: string): Promise<Membership> {
    const missing = notFound('Workspace not found.');
    if (!isUuid(workspaceId)) throw missing;
    const key = workspaceId.toLowerCase();
    if (actor.apiKey && actor.apiKey.workspaceId.toLowerCase() !== key) throw missing;
    const byWorkspace = this.memo.get(actor) ?? new Map<string, { at: number; membership: Promise<Membership> }>();
    this.memo.set(actor, byWorkspace);
    const known = byWorkspace.get(key);
    if (known && Date.now() - known.at < MEMO_MS) return known.membership;
    const membership = this.seededByRun(actor, key, known === undefined) ?? this.read(actor.userId, workspaceId);
    byWorkspace.set(key, { at: Date.now(), membership });
    return membership;
  }

  /**
   * A run token's membership, read with its run in the same request (RunTokensService): only for
   * the run's own workspace, and only the first time this request asks.
   */
  private seededByRun(actor: Actor, workspaceId: string, first: boolean): Promise<Membership> | null {
    const run = actor.run;
    const workspace = run?.record?.workspace;
    if (!first || !run || run.role === undefined || !workspace || workspace.id.toLowerCase() !== workspaceId) return null;
    return run.role ? Promise.resolve({ workspace, role: run.role }) : Promise.reject(notFound('Workspace not found.'));
  }

  /** One statement: TypeORM's findOne with the workspace relation sends two. */
  private async read(userId: string, workspaceId: string): Promise<Membership> {
    const rows: Array<{ role: string; id: string; name: string; slug: string; logo: string | null; metadata: string | null; created_at: Date }> =
      await this.members.query(
        `SELECT m."role", w."id", w."name", w."slug", w."logo", w."metadata", w."created_at"
         FROM "workspace_members" m JOIN "workspaces" w ON w."id" = m."workspace_id"
         WHERE m."workspace_id" = $1 AND m."user_id" = $2`,
        [workspaceId, userId],
      );
    const row = rows[0];
    if (!row) throw notFound('Workspace not found.');
    const workspace: Workspace = { id: row.id, name: row.name, slug: row.slug, logo: row.logo, metadata: row.metadata, createdAt: row.created_at };
    return { workspace, role: primaryRole(row.role) };
  }

  /** The membership of an owner or admin; members get 403. */
  async requireAdmin(actor: Actor, workspaceId: string, action: string): Promise<Membership> {
    const membership = await this.membership(actor, workspaceId);
    if (membership.role === 'member') throw forbidden(`Only owners and admins can ${action}.`);
    return membership;
  }

  /** The workspaces a person is in, oldest membership first: at most `limit`. */
  async workspaceIdsOf(userId: string, limit: number): Promise<string[]> {
    if (!isUuid(userId)) return [];
    const rows = await this.members.find({ select: { workspaceId: true }, where: { userId }, order: { createdAt: 'ASC' }, take: limit });
    return rows.map((row) => row.workspaceId);
  }

  /** Whether a person is a member of a workspace. */
  async isMember(workspaceId: string, userId: string): Promise<boolean> {
    if (!isUuid(workspaceId) || !isUuid(userId)) return false;
    return this.members.existsBy({ workspaceId, userId });
  }
}
