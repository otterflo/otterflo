// Rows of item_icons (contracts/icons-and-design-links.md), as SQL other modules can run with their
// own query function, so the design module keeps its copy of a design's icon without depending on
// the icons module. Framework-free.

type Query = (sql: string, params: unknown[]) => Promise<unknown>;

export interface IconNode {
  id: string;
  rootId: string;
  path: string;
}

/** Sets (or, with null, removes) the icon of `node` in item_icons, with its source. */
export async function saveIconRow(
  query: Query,
  workspaceId: string,
  node: IconNode,
  icon: string | null,
  source: 'table' | 'design',
  updatedBy: string | null,
): Promise<void> {
  if (icon === null) {
    await query(`DELETE FROM item_icons WHERE workspace_id = $1 AND node_id = $2 AND source = $3`, [workspaceId, node.id, source]);
    return;
  }
  await query(
    `INSERT INTO item_icons (workspace_id, node_id, root_id, path, icon, source, updated_by, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (workspace_id, node_id) DO UPDATE SET root_id = EXCLUDED.root_id, path = EXCLUDED.path, icon = EXCLUDED.icon,
       source = EXCLUDED.source, updated_by = COALESCE(EXCLUDED.updated_by, item_icons.updated_by), updated_at = now()
     WHERE item_icons.icon IS DISTINCT FROM EXCLUDED.icon OR item_icons.path IS DISTINCT FROM EXCLUDED.path
       OR item_icons.root_id IS DISTINCT FROM EXCLUDED.root_id OR item_icons.source IS DISTINCT FROM EXCLUDED.source`,
    [workspaceId, node.id, node.rootId, node.path, icon, source, updatedBy],
  );
}
