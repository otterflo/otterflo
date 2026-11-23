import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import { folderKey, type Reader, readerFor, type RootAccess, type TeamRoot } from '../lib/hidden-parts.js';
import { stepPlaces, teamFolderOf } from '../lib/step-places.js';

const NONE: RootAccess = { all: false, roots: new Set() };

/**
 * Share roots (team folders) as the hidden parts of shared chats need them: what a person can
 * open now, folder names, and the roots a chat run's step used (contracts/chat-sharing.md).
 * Access follows the storage tokens' rule: owners and admins open every root, members General
 * and their teams' roots, and someone who left the workspace none.
 */
@Injectable()
export class ShareRootsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tasks: TasksService,
  ) {}

  /** The workspace's teams and their folders. */
  async teams(workspaceId: string): Promise<TeamRoot[]> {
    if (!isUuid(workspaceId)) return [];
    const rows: Array<{ id: string; name: string; key: string; root_id: string }> = await this.dataSource.query(
      `SELECT "id", "name", "key", "root_id" FROM "teams" WHERE "workspace_id" = $1 ORDER BY lower("name"), "id"`,
      [workspaceId],
    );
    return rows.map((row) => ({ id: row.id, name: row.name, key: row.key, rootId: row.root_id }));
  }

  /** What a person can open in a workspace now. */
  async accessOf(workspaceId: string, userId: string): Promise<RootAccess> {
    if (!isUuid(workspaceId) || !isUuid(userId)) return NONE;
    const members: Array<{ role: string }> = await this.dataSource.query(
      `SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`,
      [workspaceId, userId],
    );
    if (!members.length) return NONE;
    if (primaryRole(members[0]!.role) !== 'member') return { all: true, roots: new Set() };
    const rows: Array<{ root_id: string }> = await this.dataSource.query(
      `SELECT t."root_id" FROM "teams" t
       WHERE t."workspace_id" = $1
         AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))`,
      [workspaceId, userId],
    );
    return { all: false, roots: new Set(rows.map((row) => row.root_id)) };
  }

  /** Every share root a person can open now, by id. */
  async rootsOf(workspaceId: string, userId: string, teams?: readonly TeamRoot[]): Promise<string[]> {
    const access = await this.accessOf(workspaceId, userId);
    if (!access.all) return [...access.roots];
    return (teams ?? (await this.teams(workspaceId))).map((team) => team.rootId);
  }

  /** A reader's view of the workspace's folders, as their access is now. */
  async reader(workspaceId: string, userId: string, teams?: readonly TeamRoot[]): Promise<Reader> {
    const [all, access] = await Promise.all([teams ? Promise.resolve(teams) : this.teams(workspaceId), this.accessOf(workspaceId, userId)]);
    return readerFor(all, access);
  }

  /**
   * The share roots a chat run's step (or approval card) uses: the places its tool and input
   * name (lib/step-places.ts). It fails closed: whatever can't be pinned to a team folder (no
   * input, an unknown tool, a path, team or task that matches none) counts as every folder the
   * run's person can open now.
   */
  async rootsForStep(run: { workspaceId: string; startedBy: string }, tool: { name: string; server: string }, input: unknown): Promise<string[]> {
    const places = stepPlaces(tool, input);
    const teams = await this.teams(run.workspaceId);
    const everywhere = () => this.rootsOf(run.workspaceId, run.startedBy, teams);
    if (places.everywhere) return everywhere();
    const roots = new Set<string>();
    // Every team that could be the one meant: if two could, both count.
    for (const path of places.paths) {
      const folder = teamFolderOf(path);
      const matches = folder ? teams.filter((team) => folderKey(team.name) === folderKey(folder)) : [];
      if (!matches.length) return everywhere();
      for (const team of matches) roots.add(team.rootId);
    }
    for (const given of places.teams) {
      const wanted = given.trim().replace(/^\/+|\/+$/g, '');
      const matches = teams.filter(
        (team) => team.id === wanted || folderKey(team.name) === folderKey(wanted) || team.key.toLowerCase() === wanted.toLowerCase(),
      );
      if (!matches.length) return everywhere();
      for (const team of matches) roots.add(team.rootId);
    }
    for (const taskId of places.taskIds) {
      const folder = await this.tasks.folderOf(run.workspaceId, taskId);
      if (!folder) return everywhere();
      roots.add(folder.rootId);
    }
    return [...roots];
  }
}
