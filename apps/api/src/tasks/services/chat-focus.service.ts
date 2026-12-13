import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { invalid } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { TeamsService } from '../../teams/services/teams.service.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import { type ChatFocus, NOT_A_FOCUS, type RunFocus } from '../lib/chat-focus.js';

/** A team or a project_index row, by its folder's node. */
interface FocusRow {
  kind: 'team' | 'project';
  folder_id: string;
  name: string;
  path: string;
  root_id: string;
  team_id: string | null;
  team_name: string | null;
  project_index_id: string | null;
}

/**
 * A chat's focus (contracts/product-api.md, "A chat's focus"): a team (its folder, the team's share
 * root) or a project (a folder with project.md, from the index of project.md files), named by its
 * folder's node so it follows the folder when it moves. A team counts for the people in it (General:
 * everyone); a project for those who can open its team folder (owners and admins: every one), as
 * a project's page and its tasks go. One that is gone, or out of a person's reach, reads as none.
 */
@Injectable()
export class ChatFocusService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly teams: TeamsService,
  ) {}

  /** The focus a chat may be set to, for `userId`. 400 otherwise, in the same words whether it is missing or out of reach. */
  async check(workspaceId: string, userId: string, focusId: string): Promise<ChatFocus> {
    const found = (await this.shown(workspaceId, userId, [focusId])).get(focusId);
    if (!found) throw invalid(NOT_A_FOCUS, { reason: 'not_a_focus' });
    return found;
  }

  /** Of these folders, the ones that are a focus `userId` may have now, by folder node. */
  async shown(workspaceId: string, userId: string, focusIds: ReadonlyArray<string | null | undefined>): Promise<Map<string, ChatFocus>> {
    const found = await this.reachable(workspaceId, userId, focusIds);
    return new Map([...found].map(([id, row]) => [id, toFocus(row)]));
  }

  /**
   * A chat run's focus, as its person may have it now (contracts/agent-runs.md, "A chat's focus"):
   * its chat's, with its share root, its team's name and, for a project, its id in the project
   * index. Null for any other run, a chat without one, or one its person can't have.
   */
  async ofRun(run: { kind: string; chatId?: string | null; workspaceId: string; startedBy: string }): Promise<RunFocus | null> {
    if (run.kind !== 'chat' || !run.chatId || !isUuid(run.chatId)) return null;
    const rows: Array<{ focus_id: string | null }> = await this.db.query(`SELECT "focus_id" FROM "chats" WHERE "id" = $1 AND "workspace_id" = $2`, [run.chatId, run.workspaceId]);
    const focusId = rows[0]?.focus_id ?? null;
    if (!focusId) return null;
    const row = (await this.reachable(run.workspaceId, run.startedBy, [focusId])).get(focusId);
    if (!row) return null;
    return { ...toFocus(row), rootId: row.root_id, teamName: row.team_name, projectIndexId: row.project_index_id };
  }

  /** The teams `userId` is in and the projects they can open, among these folder nodes. */
  private async reachable(workspaceId: string, userId: string, focusIds: ReadonlyArray<string | null | undefined>): Promise<Map<string, FocusRow>> {
    const ids = [...new Set(focusIds.filter((id): id is string => !!id && isUuid(id)))];
    if (!ids.length || !isUuid(workspaceId) || !isUuid(userId)) return new Map();
    const members: Array<{ role: string }> = await this.db.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]);
    if (!members[0]) return new Map();
    const rows: FocusRow[] = await this.db.query(
      `SELECT 'team' AS "kind", t."root_id" AS "folder_id", t."name", '/' || t."name" AS "path", t."root_id", t."id" AS "team_id", t."name" AS "team_name",
              NULL::uuid AS "project_index_id"
       FROM "teams" t
       WHERE t."workspace_id" = $1 AND t."root_id" = ANY($2::uuid[])
         AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $3))
       UNION ALL
       SELECT * FROM (
         SELECT DISTINCT ON (p."folder_node_id") 'project' AS "kind", p."folder_node_id" AS "folder_id", p."name", p."path", p."root_id", t."id" AS "team_id",
                t."name" AS "team_name", p."id" AS "project_index_id"
         FROM "project_index" p LEFT JOIN "teams" t ON t."workspace_id" = p."workspace_id" AND t."root_id" = p."root_id"
         WHERE p."workspace_id" = $1 AND p."folder_node_id" = ANY($2::uuid[])
         ORDER BY p."folder_node_id", p."indexed_at" DESC
       ) projects`,
      [workspaceId, ids, userId],
    );
    // A project: owners and admins open every team folder; a member, General and their own teams'.
    const roots = primaryRole(members[0].role) === 'member' ? new Set(await this.teams.memberRootIds(workspaceId, userId)) : null;
    return new Map(rows.filter((row) => row.kind === 'team' || !roots || roots.has(row.root_id)).map((row) => [row.folder_id, row]));
  }
}

function toFocus(row: FocusRow): ChatFocus {
  return { kind: row.kind, id: row.folder_id, name: row.name, path: row.path, teamId: row.team_id };
}
