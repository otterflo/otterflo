import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { keyWorkspaceId } from '../../api-keys/services/api-keys.service.js';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { MemberActivityService } from './member-activity.service.js';
import { forbidden, lastOwner, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { personalMemoryLock } from '../../memory/lib/memory-scope.js';
import { MyFilesService } from '../../my-files/services/my-files.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { primaryRole, WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { MemberDto, MemberRole } from '../dto/members.dto.js';

/** Changes to one workspace's members take turns on this advisory lock (two-key form, "ofmb"). */
const MEMBERS_LOCK = 0x6f66_6d62;

const lockMembers = (tx: EntityManager, workspaceId: string) =>
  tx.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [MEMBERS_LOCK, workspaceId]);

const NOT_A_MEMBER = 'No member of this workspace has that userId.';

interface MemberRow {
  user_id: string;
  role: string;
  last_active_at: Date | null;
  name: string;
  email: string;
  image: string | null;
}

interface Membership {
  userId: string;
  /** As stored: Better Auth allows several roles, comma-separated. */
  raw: string;
  role: MemberRole;
}

/**
 * A workspace's members: listing them, changing roles and removing people (leaving included).
 * Here rather than in WorkspacesModule because removing someone stops their runs, and
 * RunsModule imports WorkspacesModule.
 *
 * Owners change or remove anyone. Admins change or remove members and admins, but not owners,
 * and make nobody an owner. Members change nothing, but anyone can leave. A workspace always
 * keeps an owner (409 `last_owner`).
 */
@Injectable()
export class MembersService {
  private readonly logger = new Logger(MembersService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly runs: RunsService,
    private readonly activity: MemberActivityService,
    private readonly agentFiles: AgentFilesNotifier,
    private readonly myFiles: MyFilesService,
  ) {}

  /** The workspace's members, oldest membership first. */
  async list(actor: Actor, id: string): Promise<MemberDto[]> {
    const { workspace, role } = await this.access.membership(actor, id);
    return this.views(this.dataSource.manager, workspace.id, { userId: actor.userId, role });
  }

  async updateRole(actor: Actor, id: string, userId: string, role: MemberRole): Promise<MemberDto> {
    // The stored id, whatever the path's letter case: it keys the lock.
    const workspaceId = (await this.access.membership(actor, id)).workspace.id;
    if (actor.apiKey) throw forbidden('Roles are changed by a signed-in person, not an API key.');
    // Their generated files say their role (contracts/agents-anywhere.md, "Keeping them current").
    return this.agentFiles.after(this.dataSource.transaction(async (tx) => {
      await lockMembers(tx, workspaceId);
      const caller = await this.membershipOf(tx, workspaceId, actor.userId);
      if (!caller) throw notFound('Workspace not found.');
      if (caller.role === 'member') throw forbidden('Only owners and admins can change roles.');
      const target = isUuid(userId) ? await this.membershipOf(tx, workspaceId, userId) : null;
      if (!target) throw notFound(NOT_A_MEMBER);
      if (caller.role === 'admin' && target.role === 'owner') throw forbidden("Only owners can change an owner's role.");
      if (caller.role === 'admin' && role === 'owner') throw forbidden('Only owners can make someone an owner.');
      if (target.role === 'owner' && role !== 'owner' && (await this.ownerCount(tx, workspaceId)) <= 1) {
        throw lastOwner();
      }
      if (target.raw !== role) {
        await tx.query(`UPDATE "workspace_members" SET "role" = $3 WHERE "workspace_id" = $1 AND "user_id" = $2`, [
          workspaceId,
          target.userId,
          role,
        ]);
      }
      const viewer = { userId: caller.userId, role: target.userId === caller.userId ? role : caller.role };
      const [member] = await this.views(tx, workspaceId, viewer, target.userId);
      return member!;
    }), workspaceId, [userId], 'member_role');
  }

  /**
   * Removes someone from the workspace, or the caller themselves (leaving). Their team rows and
   * their API keys for the workspace go, their My files is archived, and the runs they started
   * there stop. Their sessions
   * stay, but stop working here.
   */
  async remove(actor: Actor, id: string, userId: string): Promise<void> {
    const workspaceId = (await this.access.membership(actor, id)).workspace.id;
    if (actor.apiKey) throw forbidden('People are removed by a signed-in person, not an API key.');
    const self = isUuid(userId) && userId.toLowerCase() === actor.userId.toLowerCase();
    const removedId = await this.dataSource.transaction(async (tx) => {
      await lockMembers(tx, workspaceId);
      const caller = await this.membershipOf(tx, workspaceId, actor.userId);
      if (!caller) throw notFound('Workspace not found.');
      if (!self && caller.role === 'member') throw forbidden('Only owners and admins can remove people from the workspace.');
      const target = self ? caller : isUuid(userId) ? await this.membershipOf(tx, workspaceId, userId) : null;
      if (!target) throw notFound(NOT_A_MEMBER);
      if (!self && caller.role === 'admin' && target.role === 'owner') throw forbidden('Only owners can remove an owner.');
      if (target.role === 'owner' && (await this.ownerCount(tx, workspaceId)) <= 1) {
        throw lastOwner(self ? 'You are the only owner. Make someone else an owner before you leave.' : undefined);
      }
      await this.deleteMembership(tx, workspaceId, target.userId);
      // Removed by someone else: they can't come back through domain join until they are invited
      // again (contracts/onboarding.md, "Domain join"). Leaving on their own blocks nothing.
      if (!self) {
        await tx.query(
          `INSERT INTO "workspace_join_blocks" ("workspace_id", "user_id", "blocked_by") VALUES ($1, $2, $3)
           ON CONFLICT ("workspace_id", "user_id") DO UPDATE SET "blocked_by" = EXCLUDED."blocked_by", "blocked_at" = now()`,
          [workspaceId, target.userId, actor.userId],
        );
      }
      return target.userId;
    });

    this.activity.forget(workspaceId, removedId);
    // Their My files: nobody opens it now, owners included (contracts/product-api.md, "My files").
    await this.myFiles.personLeft(workspaceId, removedId);
    await this.agentFiles.touch(workspaceId, [removedId], 'member_removed');
    try {
      await this.runs.stopStartedBy(workspaceId, removedId, { userId: actor.userId, name: displayName(actor) });
    } catch (error) {
      // They are out already, so their runs can't reach the workspace; they end when they next try.
      this.logger.error(`Could not stop the runs of ${removedId} in workspace ${workspaceId}: ${String(error)}`);
    }
  }

  /**
   * Their team rows (keeping Better Auth's counters in step), their API keys for the workspace,
   * the membership, and their sessions' active workspace.
   */
  private async deleteMembership(tx: EntityManager, workspaceId: string, userId: string): Promise<void> {
    const rows: Array<{ team_id: string }> = await tx.query(
      `SELECT tm."team_id" FROM "team_members" tm JOIN "teams" t ON t."id" = tm."team_id"
       WHERE t."workspace_id" = $1 AND tm."user_id" = $2`,
      [workspaceId, userId],
    );
    const teamIds = rows.map((row) => row.team_id);
    if (teamIds.length) {
      await tx.query(`DELETE FROM "team_members" WHERE "user_id" = $1 AND "team_id" = ANY($2::uuid[])`, [userId, teamIds]);
      // Better Auth's member counter, recounted as TeamsService does.
      await tx.query(
        `UPDATE "teams" SET "member_count" = (SELECT count(*) FROM "team_members" tm WHERE tm."team_id" = "teams"."id")
         WHERE "id" = ANY($1::uuid[])`,
        [teamIds],
      );
    }
    // A key belongs to one workspace (its metadata); the text match narrows, keyWorkspaceId() decides.
    const keys: Array<{ id: string; metadata: string | null }> = await tx.query(
      `SELECT "id", "metadata" FROM "api_keys" WHERE "reference_id" = $1 AND "metadata" ILIKE $2`,
      [userId, `%${workspaceId}%`],
    );
    const keyIds = keys.filter((key) => keyWorkspaceId(key.metadata)?.toLowerCase() === workspaceId.toLowerCase()).map((key) => key.id);
    if (keyIds.length) await tx.query(`DELETE FROM "api_keys" WHERE "id" = ANY($1::uuid[])`, [keyIds]);
    // Their personal memories go with their Private at once, and their tombstones (contracts/memory.md,
    // "Leaving the workspace"); their settings and pending suggestions hang on the membership. The
    // lock waits out an index of their file already under way, and holds off the next one.
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [personalMemoryLock(workspaceId, userId)]);
    await tx.query(`DELETE FROM "memory_files" WHERE "workspace_id" = $1 AND "scope" = 'personal' AND "user_id" = $2`, [workspaceId, userId]);
    await tx.query(`DELETE FROM "memory_forgotten" WHERE "workspace_id" = $1 AND "scope_key" = $2`, [workspaceId, `personal:${userId}`]);
    await tx.query(`DELETE FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]);
    // As Better Auth does when someone leaves: the workspace is no longer active in their sessions.
    await tx.query(`UPDATE "sessions" SET "active_workspace_id" = NULL WHERE "user_id" = $1 AND "active_workspace_id" = $2`, [
      userId,
      workspaceId,
    ]);
  }

  private async membershipOf(tx: EntityManager, workspaceId: string, userId: string): Promise<Membership | null> {
    const rows: Array<{ user_id: string; role: string }> = await tx.query(
      `SELECT "user_id", "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`,
      [workspaceId, userId],
    );
    const row = rows[0];
    return row ? { userId: row.user_id, raw: row.role, role: primaryRole(row.role) } : null;
  }

  private async ownerCount(tx: EntityManager, workspaceId: string): Promise<number> {
    const rows: Array<{ owners: number }> = await tx.query(
      `SELECT count(*)::int AS "owners" FROM "workspace_members"
       WHERE "workspace_id" = $1 AND 'owner' = ANY (string_to_array(replace("role", ' ', ''), ','))`,
      [workspaceId],
    );
    return rows[0]?.owners ?? 0;
  }

  /**
   * Members as `viewer` sees them. `teamIds` leaves out General, and for a member viewer every
   * team they aren't in: owners and admins see all teams' members, as with folder access.
   */
  private async views(
    manager: EntityManager,
    workspaceId: string,
    viewer: { userId: string; role: MemberRole },
    onlyUserId?: string,
  ): Promise<MemberDto[]> {
    const only = onlyUserId ?? null;
    const rows: MemberRow[] = await manager.query(
      `SELECT m."user_id", m."role", m."last_active_at", u."name", u."email", u."image"
       FROM "workspace_members" m JOIN "users" u ON u."id" = m."user_id"
       WHERE m."workspace_id" = $1 AND ($2::uuid IS NULL OR m."user_id" = $2::uuid)
       ORDER BY m."created_at", m."id"`,
      [workspaceId, only],
    );
    const teams: Array<{ user_id: string; team_id: string }> = await manager.query(
      `SELECT tm."user_id", tm."team_id"
       FROM "team_members" tm JOIN "teams" t ON t."id" = tm."team_id"
       WHERE t."workspace_id" = $1 AND NOT t."is_general"
         AND ($2::uuid IS NULL OR tm."user_id" = $2::uuid)
         AND ($3::uuid IS NULL OR EXISTS (
           SELECT 1 FROM "team_members" mine WHERE mine."team_id" = tm."team_id" AND mine."user_id" = $3::uuid))
       ORDER BY lower(t."name"), t."created_at", t."id"`,
      [workspaceId, only, viewer.role === 'member' ? viewer.userId : null],
    );
    const teamIds = new Map<string, string[]>();
    for (const row of teams) teamIds.set(row.user_id, [...(teamIds.get(row.user_id) ?? []), row.team_id]);
    return rows.map((row) => ({
      userId: row.user_id,
      name: row.name,
      email: row.email,
      image: row.image,
      role: primaryRole(row.role),
      teamIds: teamIds.get(row.user_id) ?? [],
      lastActiveAt: row.last_active_at,
    }));
  }
}
