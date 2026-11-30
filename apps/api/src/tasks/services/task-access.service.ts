import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { agentFromClientInfo } from '../../mcp/lib/agent.js';
import { TeamsService } from '../../teams/services/teams.service.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { parseRef } from '../lib/fields.js';
import type { RefDto } from '../dto/tasks.dto.js';

/** What the caller can reach in a workspace. */
export interface TaskScope {
  actor: Actor;
  workspaceId: string;
  role: WorkspaceRole;
  /** The team folders a member reaches (General and their teams); null for owners and admins. */
  rootIds: string[] | null;
}

export interface TeamRef {
  id: string;
  name: string;
  key: string;
  rootId: string;
  isGeneral: boolean;
}

/** Turns "user:<id>" and "agent:<id>" into { type, id, name }. */
export type RefResolver = (ref: string | null | undefined) => RefDto | null;

/**
 * Who can see and change tasks: everyone in a workspace sees General's tasks; members see the
 * tasks of the teams they belong to; owners and admins see every team's.
 */
@Injectable()
export class TaskAccessService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly teams: TeamsService,
  ) {}

  async scope(actor: Actor, workspaceId: string): Promise<TaskScope> {
    const { role } = await this.access.membership(actor, workspaceId);
    const rootIds = role === 'member' ? await this.teams.memberRootIds(workspaceId, actor.userId) : null;
    return { actor, workspaceId, role, rootIds };
  }

  canReach(scope: TaskScope, rootId: string): boolean {
    return scope.rootIds === null || scope.rootIds.includes(rootId);
  }

  /** A team the caller can work in. */
  async team(scope: TaskScope, teamId: string): Promise<TeamRef> {
    const team = isUuid(teamId) ? (await this.teamRows(scope.workspaceId, teamId))[0] : undefined;
    if (!team) throw notFound('Team not found.');
    if (!this.canReach(scope, team.rootId)) throw forbidden(`Join the ${team.name} team to work on its tasks.`);
    return team;
  }

  /** The teams the caller can work in, General first. */
  async reachableTeams(scope: TaskScope): Promise<TeamRef[]> {
    return (await this.teamRows(scope.workspaceId)).filter((team) => this.canReach(scope, team.rootId));
  }

  async isMember(workspaceId: string, userId: string): Promise<boolean> {
    return this.access.isMember(workspaceId, userId);
  }

  /** A resolver for the refs in `refs`, with people's names looked up once. */
  async refs(refs: Iterable<string | null | undefined>): Promise<RefResolver> {
    const userIds = new Set<string>();
    for (const ref of refs) {
      const parsed = ref ? parseRef(ref) : null;
      if (parsed?.type === 'user' && isUuid(parsed.id)) userIds.add(parsed.id);
    }
    const rows: Array<{ id: string; name: string; email: string }> = userIds.size
      ? await this.dataSource.query(`SELECT id, name, email FROM users WHERE id = ANY($1::uuid[])`, [[...userIds]])
      : [];
    const names = new Map(rows.map((row) => [row.id, row.name?.trim() || row.email]));
    return (ref) => {
      const parsed = ref ? parseRef(ref) : null;
      if (!parsed) return null;
      if (parsed.type === 'user') return { type: 'user', id: parsed.id, name: names.get(parsed.id) ?? parsed.id };
      return { type: 'agent', id: parsed.id, name: agentFromClientInfo({ name: parsed.id }).name };
    };
  }

  private async teamRows(workspaceId: string, teamId?: string): Promise<TeamRef[]> {
    const rows: Array<{ id: string; name: string; key: string; root_id: string; is_general: boolean }> = await this.dataSource.query(
      `SELECT id, name, key, root_id, is_general FROM teams
       WHERE workspace_id = $1 AND ($2::uuid IS NULL OR id = $2::uuid)
       ORDER BY is_general DESC, lower(name)`,
      [workspaceId, teamId ?? null],
    );
    return rows.map((row) => ({ id: row.id, name: row.name, key: row.key, rootId: row.root_id, isGeneral: row.is_general }));
  }
}
