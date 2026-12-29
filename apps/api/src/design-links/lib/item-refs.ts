// What a change event means for rows that name a node by id (item_icons, task_design_links):
// contracts/icons-and-design-links.md, "Clean-up and following". Framework-free.

/** The parts of a storage change event (contracts/change-events.md) the item refs read. */
export interface RefChange {
  workspaceId: string;
  nodeId: string;
  rootId: string;
  /** On a move into another share root, the root the node left; null otherwise. */
  fromRootId: string | null;
  kind: string;
  nodeKind: 'file' | 'folder';
  /** The node's path after the change; null when the event doesn't say. */
  path: string | null;
}

/** A path as storage compares it: NFC, any case, no trailing slash. */
const key = (path: string) => path.normalize('NFC').toLowerCase().replace(/\/+$/, '');

/**
 * The rows a delete may take: the deleted node's own, and for a folder, those whose path is at or
 * inside the folder's (whole names only: /Marketing/Spring isn't inside /Marketing/Spr). Each one
 * not the deleted node itself is checked against storage before it goes.
 */
export function refRowsInside<T extends { node_id: string; path: string }>(rows: readonly T[], change: Pick<RefChange, 'nodeId' | 'nodeKind' | 'path'>): T[] {
  const folder = change.nodeKind === 'folder' && change.path ? key(change.path) : null;
  return rows.filter((row) => {
    if (row.node_id === change.nodeId) return true;
    if (!folder) return false;
    const path = key(row.path);
    return path === folder || path.startsWith(`${folder}/`);
  });
}
