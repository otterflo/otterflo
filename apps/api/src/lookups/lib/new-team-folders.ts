// "New team folders start on" (contracts/lookups.md, "Which lookups a caller has"): when a
// workspace has it off, a team folder made now starts with every lookup off, as a team-scope
// `all` row. Called in the team's own transaction (TeamsService.create). Framework-free.
import type { EntityManager } from 'typeorm';

/** Writes the new team's `all` row, off, when the workspace says new team folders start off. */
export async function startNewTeamFolder(manager: Pick<EntityManager, 'query'>, workspaceId: string, teamId: string): Promise<void> {
  await manager.query(
    `INSERT INTO "lookup_switches" ("workspace_id", "team_id", "target", "on", "set_at")
     SELECT $1, $2, 'all', false, now() WHERE EXISTS (SELECT 1 FROM "lookup_settings" WHERE "workspace_id" = $1 AND NOT "new_team_folders_on")
     ON CONFLICT DO NOTHING`,
    [workspaceId, teamId],
  );
}
