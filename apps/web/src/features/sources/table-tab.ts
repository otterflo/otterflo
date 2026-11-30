/**
 * A database table open as a tab in Files (W39). Tabs are node ids; a table's tab id is
 * `table:<sourceId>:<schema>.<table>`, which no node id can be (they are UUIDs). Plain functions,
 * so the files store keeps these tabs like any other.
 */

const PREFIX = "table:";

/** The tab id of a table of a source (`tableId`: `public.contacts`). */
export const tableTabId = (sourceId: string, tableId: string) => `${PREFIX}${sourceId}:${tableId}`;

/** The source and table a tab id names, or null for any other tab. */
export function parseTableTab(id: string | null | undefined): { sourceId: string; tableId: string } | null {
  if (!id?.startsWith(PREFIX)) return null;
  const rest = id.slice(PREFIX.length);
  const at = rest.indexOf(":");
  if (at <= 0 || at === rest.length - 1) return null;
  return { sourceId: rest.slice(0, at), tableId: rest.slice(at + 1) };
}

export const isTableTab = (id: string | null | undefined) => parseTableTab(id) !== null;

/** `public.contacts` → `contacts`, for the tab's label. */
export function tableName(tableId: string): string {
  const dot = tableId.indexOf(".");
  return dot === -1 ? tableId : tableId.slice(dot + 1);
}
