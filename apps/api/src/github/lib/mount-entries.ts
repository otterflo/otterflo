// A workspace's repo mounts with their paths (contracts/github.md, "Repo mounts"), read straight
// from the tables. Framework-free (it takes the connection it reads with), so modules RunsModule
// depends on, such as the workspace map, can read mounts without importing the GitHub module.
import type { DataSource, EntityManager } from 'typeorm';

/** A mount with its workspace path, for runs, the MCP guard and the workspace map. */
export interface MountEntry {
  id: string;
  workspaceId: string;
  teamId: string;
  /** The team folder's share root. */
  rootId: string;
  /** `/Engineering/Projects/acme/app`, with the team folder's name as it is now. */
  path: string;
  repo: string;
  defaultBranch: string;
  installationId: string;
  /** Its folder in storage. Null for a mount from before storage knew. */
  nodeId?: string | null;
  /** What the mount keeps from GitHub (contracts/github.md, "Repo info"). */
  summary?: string | null;
  description?: string | null;
  languages?: string[];
  readme?: { file: string; lines: string[] } | null;
  infoAt?: Date | null;
  /** The repo was removed from the App's repositories on GitHub (contracts/github.md, "Repos removed from the App"). */
  removedFromApp?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every mount of a workspace, by path. */
export async function readMountEntries(db: DataSource | EntityManager, workspaceId: string): Promise<MountEntry[]> {
  if (!UUID.test(workspaceId)) return [];
  const rows: Array<{
    id: string;
    team_id: string;
    root_id: string;
    team_name: string;
    subpath: string;
    repo: string;
    default_branch: string;
    installation_id: string;
    node_id: string | null;
    summary: string | null;
    description: string | null;
    languages: string[] | null;
    readme: { file: string; lines: string[] } | null;
    info_at: Date | null;
    removed_from_app_at: Date | null;
  }> =
    await db.query(
      `SELECT m."id", m."team_id", t."root_id", t."name" AS "team_name", m."subpath", m."repo", m."default_branch", m."installation_id", m."node_id",
         m."summary", m."description", m."languages", m."readme", m."info_at", m."removed_from_app_at"
       FROM "repo_mounts" m JOIN "teams" t ON t."id" = m."team_id"
       WHERE m."workspace_id" = $1`,
      [workspaceId],
    );
  return rows
    .map((row) => ({
      id: row.id,
      workspaceId,
      teamId: row.team_id,
      rootId: row.root_id,
      path: `/${row.team_name}/${row.subpath}`,
      repo: row.repo,
      defaultBranch: row.default_branch,
      installationId: row.installation_id,
      nodeId: row.node_id,
      summary: row.summary,
      description: row.description,
      languages: row.languages ?? [],
      readme: row.readme,
      infoAt: row.info_at,
      removedFromApp: !!row.removed_from_app_at,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}
