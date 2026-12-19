import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, type EntityManager, QueryFailedError, type Repository } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { iconToSave, requirePerson } from '../../item-icons/lib/icon-rules.js';
import { startNewTeamFolder } from '../../lookups/lib/new-team-folders.js';
import { isUuid } from '../../common/lib/ids.js';
import { isReservedRootName, RESERVED_ROOT_NAME_MESSAGE } from '../../my-files/lib/my-files.js';
import { StorageInternalClient } from '../../storage/services/storage-internal.client.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { TeamMember } from '../entities/team-member.entity.js';
import { Team } from '../entities/team.entity.js';
import { defaultTeamIcon } from '../lib/team-icons.js';
import { deriveTeamKey } from '../lib/team-key.js';
import type { CreateTeamDto, TeamDto, UpdateTeamDto } from '../dto/teams.dto.js';

interface TeamRow {
  id: string;
  name: string;
  key: string;
  color: TeamDto['color'];
  icon: TeamDto['icon'];
  custom_icon: string | null;
  root_id: string;
  is_general: boolean;
  member_count: string;
  is_member: boolean;
}

/** Better Auth's team membership key: base64url(SHA-256(JSON [teamId, userId])). */
export function teamMembershipKey(teamId: string, userId: string): string {
  return createHash('sha256').update(JSON.stringify([teamId, userId])).digest('base64url');
}

const isUniqueViolation = (error: unknown) =>
  error instanceof QueryFailedError && (error.driverError as { code?: string } | undefined)?.code === '23505';

/** The unique constraint on (workspace_id, key). */
const KEY_CONSTRAINT = 'uq_teams_key_workspace_id';
const isKeyTaken = (error: unknown) =>
  isUniqueViolation(error) &&
  ((error as QueryFailedError).driverError as { constraint?: string } | undefined)?.constraint === KEY_CONSTRAINT;

/**
 * Teams and their folders. Each team owns one share root in the storage service; General is
 * the team every member of the workspace belongs to, with or without a team_members row.
 */
@Injectable()
export class TeamsService {
  private readonly logger = new Logger(TeamsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Team) private readonly teams: Repository<Team>,
    private readonly access: WorkspaceAccessService,
    private readonly storage: StorageInternalClient,
    private readonly agentFiles: AgentFilesNotifier,
  ) {}

  async list(actor: Actor, workspaceId: string): Promise<TeamDto[]> {
    await this.access.membership(actor, workspaceId);
    return this.views(workspaceId, actor.userId);
  }

  async create(actor: Actor, workspaceId: string, input: CreateTeamDto): Promise<TeamDto> {
    await this.access.requireAdmin(actor, workspaceId, 'create teams');
    await this.assertNameFree(workspaceId, input.name);
    if (input.key) await this.assertKeyFree(workspaceId, input.key);

    const rootId = randomUUID();
    await this.storage.createRoot(workspaceId, {
      rootId,
      name: input.name,
      by: { userId: actor.userId, name: displayName(actor), agent: null },
    });
    let teamId: string | null = null;
    // A derived key can be taken by a team created at the same moment: then try the next one.
    for (let attempt = 0; teamId === null; attempt++) {
      const key = input.key ?? deriveTeamKey(input.name, await this.keysIn(workspaceId));
      try {
        teamId = await this.dataSource.transaction(async (tx) => {
          const now = new Date();
          const { identifiers } = await tx.insert(Team, {
            name: input.name,
            key,
            color: input.color,
            icon: input.icon ?? defaultTeamIcon(input.name),
            rootId,
            isGeneral: false,
            workspaceId,
            createdAt: now,
            updatedAt: now,
          });
          const id = identifiers[0]!.id as string;
          // The creator joins the team they made.
          await this.addMemberRow(tx, id, actor.userId);
          // Lookups start off in it when the workspace says new team folders do (contracts/lookups.md).
          await startNewTeamFolder(tx, workspaceId, id);
          return id;
        });
      } catch (error) {
        if (isKeyTaken(error) && !input.key && attempt < 5) continue;
        await this.storage.archiveRoot(workspaceId, rootId).catch(() => undefined);
        if (isKeyTaken(error)) throw conflict(`Another team uses the key ${key}.`);
        if (isUniqueViolation(error)) throw conflict(`A team named "${input.name}" already exists.`);
        throw error;
      }
    }
    await this.agentFiles.touch(workspaceId, { teams: [teamId] }, 'team_created');
    return this.view(workspaceId, teamId, actor.userId);
  }

  /** Renames (its folder too), recolors, re-icons or re-keys a team. */
  async update(actor: Actor, workspaceId: string, teamId: string, input: UpdateTeamDto): Promise<TeamDto> {
    const settings = input.name !== undefined || input.color !== undefined || input.icon !== undefined || input.key !== undefined;
    // The teamspace's icon alone: anyone who can open it (contracts/icons-and-design-links.md, "Teamspaces").
    if (input.customIcon !== undefined && !settings) return this.setCustomIcon(actor, workspaceId, teamId, input.customIcon);
    await this.access.requireAdmin(actor, workspaceId, 'change teams');
    const team = await this.find(workspaceId, teamId);
    const customIcon = input.customIcon === undefined ? undefined : await this.customIconFor(actor, workspaceId, input.customIcon);
    const rename = input.name !== undefined && input.name !== team.name;
    const rekey = input.key !== undefined && input.key !== team.key;
    if (rekey) await this.assertKeyFree(workspaceId, input.key!, team.id);

    if (rename) {
      await this.assertNameFree(workspaceId, input.name!, team.id);
      await this.storage.renameRoot(workspaceId, team.rootId, input.name!);
    }
    try {
      await this.teams.update(
        { id: team.id },
        {
          ...(rename ? { name: input.name } : {}),
          ...(rekey ? { key: input.key } : {}),
          ...(input.color ? { color: input.color } : {}),
          ...(input.icon ? { icon: input.icon } : {}),
          ...(customIcon !== undefined ? { customIcon } : {}),
          updatedAt: new Date(),
        },
      );
    } catch (error) {
      if (rename) {
        // Put the folder's old name back so the two stay in step.
        await this.storage.renameRoot(workspaceId, team.rootId, team.name).catch((revert: unknown) => {
          this.logger.error(`Team ${team.id} folder kept the name "${input.name}": ${String(revert)}`);
        });
      }
      if (isKeyTaken(error)) throw conflict(`Another team uses the key ${input.key}.`);
      if (isUniqueViolation(error)) throw conflict(`A team named "${input.name}" already exists.`);
      throw error;
    }
    await this.agentFiles.touch(workspaceId, { teams: [team.id] }, 'team_changed');
    return this.view(workspaceId, team.id, actor.userId);
  }

  /**
   * Sets or clears (null) a teamspace's icon. Anyone who can open the teamspace may (its members,
   * everyone for General, owners and admins), as a person: never an API key, a run or a connected agent.
   */
  async setCustomIcon(actor: Actor, workspaceId: string, teamId: string, value: string | null): Promise<TeamDto> {
    requirePerson(actor);
    const { role } = await this.access.membership(actor, workspaceId);
    const team = await this.find(workspaceId, teamId);
    if (role === 'member' && !team.isGeneral && !(await this.memberRootIds(workspaceId, actor.userId)).includes(team.rootId)) {
      throw forbidden(`Join the ${team.name} team to change its icon.`);
    }
    const customIcon = await this.customIconFor(actor, workspaceId, value);
    await this.teams.update({ id: team.id }, { customIcon, updatedAt: new Date() });
    return this.view(workspaceId, team.id, actor.userId);
  }

  /** The team for a root node (a team folder), or null. */
  async byRoot(workspaceId: string, rootId: string): Promise<{ id: string } | null> {
    const team = await this.teams.findOne({ where: { workspaceId, rootId }, select: { id: true } });
    return team ? { id: team.id } : null;
  }

  private async customIconFor(actor: Actor, workspaceId: string, value: string | null): Promise<string | null> {
    requirePerson(actor);
    return iconToSave((sql, params) => this.dataSource.query(sql, params), workspaceId, value);
  }

  async addMember(actor: Actor, workspaceId: string, teamId: string, userId: string): Promise<void> {
    await this.access.requireAdmin(actor, workspaceId, 'change team members');
    const team = await this.find(workspaceId, teamId);
    if (!(await this.access.isMember(workspaceId, userId))) {
      throw notFound('No member of this workspace has that userId.');
    }
    // Everyone is already in General.
    if (team.isGeneral) return;
    await this.dataSource.transaction((tx) => this.addMemberRow(tx, team.id, userId));
    await this.agentFiles.touch(workspaceId, [userId], 'team_member_added');
  }

  async removeMember(actor: Actor, workspaceId: string, teamId: string, userId: string): Promise<void> {
    await this.access.requireAdmin(actor, workspaceId, 'change team members');
    const team = await this.find(workspaceId, teamId);
    if (team.isGeneral) throw invalid('Everyone in the workspace belongs to General.');
    if (!isUuid(userId)) return;
    await this.dataSource.transaction(async (tx) => {
      await tx.delete(TeamMember, { teamId: team.id, userId });
      await this.syncMemberCount(tx, team.id);
    });
    await this.agentFiles.touch(workspaceId, [userId], 'team_member_removed');
  }

  /** The share roots a person reaches as a member: General plus each team they belong to. */
  async memberRootIds(workspaceId: string, userId: string): Promise<string[]> {
    const rows: Array<{ root_id: string }> = await this.dataSource.query(
      `SELECT t.root_id FROM teams t
       WHERE t.workspace_id = $1
         AND (t.is_general OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = $2))`,
      [workspaceId, userId],
    );
    return rows.map((row) => row.root_id);
  }

  /**
   * Gives out the team's next task number: MKT-12 after MKT-11. Numbers are never reused;
   * one that fails to become a task leaves a gap.
   */
  async nextTaskNumber(workspaceId: string, teamId: string): Promise<{ key: string; number: number }> {
    // For UPDATE, TypeORM answers [rows, affected].
    const [rows]: [Array<{ key: string; task_counter: number }>, number] = await this.dataSource.query(
      `UPDATE teams SET task_counter = task_counter + 1 WHERE id = $1 AND workspace_id = $2 RETURNING key, task_counter`,
      [teamId, workspaceId],
    );
    const row = rows[0];
    if (!row) throw notFound('Team not found.');
    return { key: row.key, number: row.task_counter };
  }

  /** Moves the counter past a number a task file already uses (one written without the API). */
  async noteTaskNumber(rootId: string, key: string, number: number): Promise<void> {
    await this.dataSource.query(
      `UPDATE teams SET task_counter = $3 WHERE root_id = $1 AND key = $2 AND task_counter < $3`,
      [rootId, key, number],
    );
  }

  private async find(workspaceId: string, teamId: string): Promise<Team> {
    const team = isUuid(teamId) ? await this.teams.findOneBy({ id: teamId, workspaceId }) : null;
    if (!team) throw notFound('Team not found.');
    return team;
  }

  /**
   * Team names are folder names, unique in a workspace regardless of case. "My files" and "From
   * chats" are everyone's own (contracts/product-api.md, "My files and From chats").
   */
  private async assertNameFree(workspaceId: string, name: string, exceptTeamId?: string): Promise<void> {
    if (isReservedRootName(name)) throw invalid(RESERVED_ROOT_NAME_MESSAGE);
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM teams
       WHERE workspace_id = $1 AND lower(name) = lower($2) AND ($3::uuid IS NULL OR id <> $3::uuid)`,
      [workspaceId, name, exceptTeamId ?? null],
    );
    if (rows.length) throw conflict(`A team named "${name}" already exists.`);
  }

  /** Keys are unique in a workspace. */
  private async assertKeyFree(workspaceId: string, key: string, exceptTeamId?: string): Promise<void> {
    const rows: Array<{ name: string }> = await this.dataSource.query(
      `SELECT name FROM teams WHERE workspace_id = $1 AND key = $2 AND ($3::uuid IS NULL OR id <> $3::uuid)`,
      [workspaceId, key, exceptTeamId ?? null],
    );
    if (rows.length) throw conflict(`The key ${key} is used by ${rows[0]!.name}.`);
  }

  private async keysIn(workspaceId: string): Promise<string[]> {
    const rows: Array<{ key: string | null }> = await this.dataSource.query(`SELECT key FROM teams WHERE workspace_id = $1`, [workspaceId]);
    return rows.flatMap((row) => (row.key ? [row.key] : []));
  }

  private async addMemberRow(tx: EntityManager, teamId: string, userId: string): Promise<void> {
    await tx
      .createQueryBuilder()
      .insert()
      .into(TeamMember)
      .values({ teamId, userId, membershipKey: teamMembershipKey(teamId, userId), createdAt: new Date() })
      .orIgnore()
      .execute();
    await this.syncMemberCount(tx, teamId);
  }

  /** Keeps Better Auth's member counter in step with the rows. */
  private async syncMemberCount(tx: EntityManager, teamId: string): Promise<void> {
    await tx.query(
      `UPDATE teams SET member_count = (SELECT count(*) FROM team_members WHERE team_id = $1) WHERE id = $1`,
      [teamId],
    );
  }

  private async view(workspaceId: string, teamId: string, userId: string): Promise<TeamDto> {
    const [team] = await this.views(workspaceId, userId, teamId);
    if (!team) throw notFound('Team not found.');
    return team;
  }

  /** Teams as the caller sees them: General first, then by name. */
  private async views(workspaceId: string, userId: string, teamId?: string): Promise<TeamDto[]> {
    const rows: TeamRow[] = await this.dataSource.query(
      `SELECT t.id, t.name, t.key, t.color, t.icon, t.custom_icon, t.root_id, t.is_general,
         CASE WHEN t.is_general
           THEN (SELECT count(*) FROM workspace_members m WHERE m.workspace_id = t.workspace_id)
           ELSE (SELECT count(*) FROM team_members tm
                 JOIN workspace_members m ON m.user_id = tm.user_id AND m.workspace_id = t.workspace_id
                 WHERE tm.team_id = t.id)
         END AS member_count,
         t.is_general OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = $2) AS is_member
       FROM teams t
       WHERE t.workspace_id = $1 AND ($3::uuid IS NULL OR t.id = $3::uuid)
       ORDER BY t.is_general DESC, lower(t.name), t.created_at`,
      [workspaceId, userId, teamId ?? null],
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      key: row.key,
      color: row.color,
      icon: row.icon,
      customIcon: row.custom_icon ?? null,
      rootId: row.root_id,
      isGeneral: row.is_general,
      memberCount: Number(row.member_count),
      isMember: row.is_member,
    }));
  }
}
