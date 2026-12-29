import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';

export interface TeamFolder {
  id: string;
  name: string;
  key: string;
  rootId: string;
  isGeneral: boolean;
}

/** A routine's folder: a team folder, or a project folder inside it. */
export interface FolderRef {
  teamId: string;
  projectId: string | null;
  rootId: string;
  /** The folder's own name: the project's, else the team's. */
  name: string;
  /** `/Marketing`, or `/Marketing/Projects/Spring launch`. */
  path: string;
  teamName: string;
}

/** What a person reads in a workspace: every team folder (owners, admins), or General and their teams'. Null role: not a member. */
export interface Reach {
  role: WorkspaceRole | null;
  teamIds: Set<string>;
}

/**
 * Folders and who reads them, for routines. The rule is the storage tokens': owners and admins
 * read every team folder, members General and the folders of their teams, and someone who left
 * none.
 */
@Injectable()
export class RoutineFoldersService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async teams(workspaceId: string, manager: EntityManager = this.dataSource.manager): Promise<Map<string, TeamFolder>> {
    if (!isUuid(workspaceId)) return new Map();
    const rows: Array<{ id: string; name: string; key: string; root_id: string; is_general: boolean }> = await manager.query(
      `SELECT "id", "name", "key", "root_id", "is_general" FROM "teams" WHERE "workspace_id" = $1`,
      [workspaceId],
    );
    return new Map(rows.map((row) => [row.id, { id: row.id, name: row.name, key: row.key, rootId: row.root_id, isGeneral: row.is_general }]));
  }

  async reach(workspaceId: string, userId: string, manager: EntityManager = this.dataSource.manager): Promise<Reach> {
    if (!isUuid(workspaceId) || !isUuid(userId)) return { role: null, teamIds: new Set() };
    const rows: Array<{ role: string; team_ids: string[] | null }> = await manager.query(
      `SELECT m."role",
              ARRAY(SELECT t."id" FROM "teams" t WHERE t."workspace_id" = m."workspace_id"
                AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = m."user_id"))) AS "team_ids"
       FROM "workspace_members" m WHERE m."workspace_id" = $1 AND m."user_id" = $2`,
      [workspaceId, userId],
    );
    const row = rows[0];
    if (!row) return { role: null, teamIds: new Set() };
    return { role: primaryRole(row.role), teamIds: new Set(row.team_ids ?? []) };
  }

  canRead(reach: Reach, teamId: string): boolean {
    if (!reach.role) return false;
    return reach.role !== 'member' || reach.teamIds.has(teamId);
  }

  /** The same rule for a query: the team folders to keep, or null for all of the workspace's. */
  readable(reach: Reach): string[] | null {
    return reach.role && reach.role !== 'member' ? null : reach.role ? [...reach.teamIds] : [];
  }

  /** A team folder, or a project folder inside it; null when either is gone or the project isn't in the team. */
  async folder(workspaceId: string, teamId: string, projectId: string | null, teams?: Map<string, TeamFolder>): Promise<FolderRef | null> {
    const team = (teams ?? (await this.teams(workspaceId))).get(teamId);
    if (!team) return null;
    if (!projectId) return { teamId, projectId: null, rootId: team.rootId, name: team.name, path: `/${team.name}`, teamName: team.name };
    const project = (await this.projects(workspaceId, [projectId])).get(projectId);
    if (!project || project.rootId !== team.rootId) return null;
    return { teamId, projectId, rootId: team.rootId, name: project.name, path: project.path, teamName: team.name };
  }

  /** Project folders by id: their name, folder path and team folder. */
  async projects(workspaceId: string, projectIds: string[]): Promise<Map<string, { name: string; path: string; rootId: string }>> {
    const ids = [...new Set(projectIds.filter(isUuid))];
    if (!ids.length) return new Map();
    const rows: Array<{ id: string; name: string; path: string; root_id: string }> = await this.dataSource.query(
      `SELECT "id", "name", "path", "root_id" FROM "project_index" WHERE "workspace_id" = $1 AND "id" = ANY($2::uuid[])`,
      [workspaceId, ids],
    );
    return new Map(rows.map((row) => [row.id, { name: row.name, path: row.path, rootId: row.root_id }]));
  }
}
