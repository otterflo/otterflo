// Who may set an icon, and whether a value may be set in a workspace
// (contracts/icons-and-design-links.md). Framework-free: callers pass their own query function.
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid } from '../../common/lib/errors.js';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';
import type { ItemGrant, RootGrants } from '../../tokens/lib/access-token.js';
import { checkIcon, parseIcon } from './icon-value.js';

export const PEOPLE_ONLY = 'Icons are set by people, in Otterflo.';

/** Icons are set by a signed-in person: never with an API key, a run token or a connected agent. */
export function requirePerson(actor: Actor): void {
  if (actor.apiKey || actor.run || actor.connection) throw forbidden(PEOPLE_ONLY);
}

type Query = (sql: string, params: unknown[]) => Promise<unknown>;

/**
 * The canonical value to save for `value` in `workspaceId` (null clears), or `400` when it isn't
 * an icon this server knows, or names an upload that isn't this workspace's.
 */
export async function iconToSave(query: Query, workspaceId: string, value: string | null): Promise<string | null> {
  if (value === null) return null;
  const checked = checkIcon(value);
  if ('error' in checked) throw invalid(checked.error);
  const icon = parseIcon(checked.icon);
  if (icon?.kind === 'upload') {
    const rows = (await query(`SELECT 1 FROM item_icon_uploads WHERE workspace_id = $1 AND id = $2`, [workspaceId, icon.id])) as unknown[];
    if (!rows.length) throw invalid("That upload isn't one of this workspace's.");
  }
  return checked.icon;
}

/**
 * Whether the person may change the icon of `node` with their session's grants: a root they hold
 * with `write` (`*` reaches every team folder, never someone's private root), or an item of a
 * private root shared with them to edit, or something inside it. `itemPaths` are the shared items'
 * current paths, by node id, for the "inside it" check.
 */
export function mayChangeIcon(
  roots: RootGrants,
  items: readonly ItemGrant[],
  node: { id: string; rootId: string; path: string },
  itemPaths: ReadonlyMap<string, string> = new Map(),
): boolean {
  const own = roots[node.rootId];
  if (own) return own.includes('write');
  if (!isPrivateRootId(node.rootId)) return (roots['*'] ?? []).includes('write');
  return items.some((item) => {
    if (item.root !== node.rootId || !item.actions.includes('write')) return false;
    if (item.node === node.id) return true;
    const path = itemPaths.get(item.node);
    return path !== undefined && node.path.startsWith(`${path.replace(/\/+$/, '')}/`);
  });
}
