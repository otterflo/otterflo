// The tasks linked to a design (contracts/icons-and-design-links.md, "Task design links"), as one
// query other modules can run with their own query function: task_design_links rows, and tasks
// whose front matter `design:` names the design's path (a design request). Only tasks the person
// reaches (General and their teams; owners and admins every team), the file that owns each ID.
// Framework-free.

type Query = (sql: string, params: unknown[]) => Promise<unknown>;

export interface LinkedTaskRow {
  task_id: string;
  title: string;
  status: string | null;
  node_id: string;
  path: string;
  icon: string | null;
}

/**
 * Linked tasks of the design `designNodeId` (at `designPath`), as `userId` may see them, by ID.
 * `rootId` keeps them to one team folder: an agent's design_get_info lists only the tasks in the
 * design's own, so its step never names a task its chat's readers can't open.
 */
export async function linkedTasks(
  query: Query,
  workspaceId: string,
  userId: string,
  designNodeId: string,
  designPath: string,
  rootId: string | null = null,
): Promise<LinkedTaskRow[]> {
  const rows = (await query(
    `SELECT DISTINCT ON (t.task_id) t.task_id, t.title, t.status, t.node_id, t.path, t.icon
     FROM task_index t
     LEFT JOIN task_ids ti ON ti.workspace_id = t.workspace_id AND ti.task_id = t.task_id
     WHERE t.workspace_id = $1 AND t.task_id IS NOT NULL AND ($5::uuid IS NULL OR t.root_id = $5::uuid)
       AND (t.task_id IN (SELECT l.task_id FROM task_design_links l WHERE l.workspace_id = $1 AND l.design_node_id = $2)
            OR lower(rtrim(t.design, '/')) = lower(rtrim($3, '/')))
       AND (EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = $1 AND m.user_id = $4 AND m.role ~ '(owner|admin)')
            OR t.root_id IN (SELECT tm.root_id FROM teams tm WHERE tm.workspace_id = $1
                             AND (tm.is_general OR EXISTS (SELECT 1 FROM team_members x WHERE x.team_id = tm.id AND x.user_id = $4))))
     ORDER BY t.task_id, (t.node_id = ti.node_id) DESC NULLS LAST, t.node_id`,
    [workspaceId, designNodeId, designPath, userId, rootId],
  )) as LinkedTaskRow[];
  return rows.sort((a, b) => a.task_id.localeCompare(b.task_id, undefined, { numeric: true }));
}
