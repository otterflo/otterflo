import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { at } from "@/lib/links";
import type { InboxCrumb, InboxLine, InboxLineContext, InboxPlace, InboxRow } from "@/features/inbox/rows";
import { MASKS, type Level, type LevelCounts, type Mask, type NameKind, type NewColumnsPolicy } from "./api";
import { countsText } from "./recommended";

/*
 * The Inbox's `new_columns` items (contracts/data-sources.md, "New columns"): a database's
 * introspection found columns it didn't have, and each got the recommended rules or stayed hidden
 * until reviewed, as the database's setting says. For owners and admins; each marks their own
 * done. Plain functions; ./inbox-view.tsx draws the open one.
 */

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export interface NewColumn {
  schema: string;
  table: string;
  column: string;
  type: string;
  level: Level;
  kind: NameKind;
  reason: string | null;
  mask: Mask;
}

export interface NewColumnsNotice {
  id: string;
  database: { id: string; name: string; teamId: string };
  policy: NewColumnsPolicy;
  counts: LevelCounts;
  columns: NewColumn[];
  truncated: boolean;
  createdAt: string;
  doneAt: string | null;
}

type Data = Record<string, unknown>;
const obj = (value: unknown): Data | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const LEVEL_VALUES: readonly Level[] = ["visible", "masked", "hidden"];
const KINDS: readonly NameKind[] = ["personal", "secret", "plain"];

function parseColumn(value: unknown): NewColumn | null {
  const data = obj(value);
  const schema = str(data?.schema);
  const table = str(data?.table);
  const column = str(data?.column);
  if (!data || !schema || !table || !column) return null;
  return {
    schema,
    table,
    column,
    type: str(data.type) ?? "",
    // Anything unknown reads as the strictest.
    level: LEVEL_VALUES.includes(data.level as Level) ? (data.level as Level) : "hidden",
    kind: KINDS.includes(data.kind as NameKind) ? (data.kind as NameKind) : "plain",
    reason: str(data.reason),
    mask: MASKS.includes(data.mask as Mask) ? (data.mask as Mask) : "full",
  };
}

/** The API's items, leaving out any it can't read. */
export function parseNewColumnsNotices(value: unknown): NewColumnsNotice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): NewColumnsNotice[] => {
    const data = obj(entry);
    const database = obj(data?.database);
    const id = str(data?.id);
    const databaseId = str(database?.id);
    if (!data || !id || !database || !databaseId) return [];
    const columns = Array.isArray(data.columns) ? data.columns.map(parseColumn).filter((column): column is NewColumn => column !== null) : [];
    const counts = obj(data.counts);
    return [
      {
        id,
        database: { id: databaseId, name: str(database.name) ?? "A database", teamId: str(database.teamId) ?? "" },
        policy: data.policy === "recommended" ? "recommended" : "hidden",
        counts: counts
          ? { columns: num(counts.columns), visible: num(counts.visible), masked: num(counts.masked), hidden: num(counts.hidden) }
          : { columns: columns.length, visible: 0, masked: 0, hidden: columns.length },
        columns,
        truncated: data.truncated === true,
        createdAt: str(data.createdAt) ?? "",
        doneAt: str(data.doneAt),
      },
    ];
  });
}

export interface NewColumnsRow extends InboxRow {
  notice: NewColumnsNotice;
}

/** Open items need the person; done ones are handled, at the time they were marked done. */
export function newColumnsRows(notices: readonly NewColumnsNotice[]): { needsYou: NewColumnsRow[]; handled: NewColumnsRow[] } {
  const needsYou: NewColumnsRow[] = [];
  const handled: NewColumnsRow[] = [];
  for (const notice of notices) {
    const key = `new_columns:${notice.id}`;
    if (notice.doneAt) handled.push({ key, at: notice.doneAt, notice });
    else needsYou.push({ key, at: notice.createdAt, notice });
  }
  return { needsYou, handled };
}

/** "3 new columns in Larkspur". */
export function newColumnsTitle(notice: Pick<NewColumnsNotice, "counts" | "database">): string {
  const n = notice.counts.columns;
  return `${n.toLocaleString("en-US")} new ${n === 1 ? "column" : "columns"} in ${notice.database.name}`;
}

/** What they got: "Recommended rules · 2 visible · 1 masked · 0 hidden", or "Hidden until you review them". */
export function newColumnsSummary(notice: Pick<NewColumnsNotice, "counts" | "policy">): string {
  return notice.policy === "recommended" ? `Recommended rules · ${countsText(notice.counts)}` : "Hidden until you review them";
}

/** The tables they are in, by name: "contacts, invoices and 2 more". */
export function newColumnsTables(notice: Pick<NewColumnsNotice, "columns">): string {
  const tables = [...new Set(notice.columns.map((column) => (column.schema === "public" ? column.table : `${column.schema}.${column.table}`)))];
  if (tables.length <= 2) return tables.join(" and ");
  return `${tables.slice(0, 2).join(", ")} and ${tables.length - 2} more`;
}

/** An item as a line in the Inbox's side panel. */
export function newColumnsLine({ notice }: NewColumnsRow, { handled }: InboxLineContext): InboxLine {
  return {
    face: { icon: "database" },
    title: newColumnsTitle(notice),
    from: "Databases",
    note: handled ? "Done" : newColumnsTables(notice) || null,
    // Nobody sees them yet: the one thing about them that can't wait forever.
    tag: !handled && notice.policy === "hidden" ? { tone: "gray", label: "Hidden" } : null,
    teamId: notice.database.teamId || null,
  };
}

/** "Larkspur › New columns". */
export const newColumnsCrumbs = ({ notice: { database } }: NewColumnsRow): InboxCrumb[] => [
  { label: database.name, icon: "database", leads: { target: at.database(database) } },
  { label: "New columns" },
];

/** The database's rules, with only these columns. */
export const newColumnsPlace = ({ notice }: NewColumnsRow): InboxPlace => ({
  label: "Look at the rules",
  target: at.database(notice.database),
  search: { tab: "masking", notice: notice.id },
});

export const newColumnsApi = {
  list: async (workspaceId: string, query: { status: "open" | "handled" | "all"; since?: string | null }): Promise<NewColumnsNotice[]> => {
    const params = new URLSearchParams({ status: query.status });
    if (query.since) params.set("since", query.since);
    return parseNewColumnsNotices(await api.request<unknown>("GET", `${ws(workspaceId)}/inbox/new-columns?${params}`));
  },
  markDone: (workspaceId: string, noticeIds: string[]) => api.request<unknown>("POST", `${ws(workspaceId)}/inbox/new-columns/done`, { noticeIds }),
};

export const newColumnsKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "inbox", "new-columns"] as const,
  list: (workspaceId: string, status: "open" | "handled" | "all", since: string | null) => [...newColumnsKeys.all(workspaceId), status, since ?? "all"] as const,
};

export function newColumnsQuery(workspaceId: string, status: "open" | "handled" | "all", since: string | null = null) {
  return queryOptions({
    queryKey: newColumnsKeys.list(workspaceId, status, since),
    queryFn: () => newColumnsApi.list(workspaceId, { status, since }),
  });
}
