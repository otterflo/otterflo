// Suspended workspaces (contracts/product-api.md, "Suspended workspaces"): the server's kill switch
// for one workspace. Its rows and words, shared by the API and the host's command (src/cli.ts).
// Framework-free: every function takes a query function, TypeORM's or a pg client's.

export const SUSPENSION_SOURCES = ['web', 'host'] as const;
export type SuspensionSource = (typeof SUSPENSION_SOURCES)[number];

/** Who suspended it when the host's command names nobody. */
export const OPERATOR_NAME = "the server's operator";

/** Who a suspension's stops are recorded as: never the admin, whom members needn't know. */
export const SUSPENSION_STOPPER = { userId: 'otterflo', name: 'Otterflo' } as const;

export const MAX_REASON_LENGTH = 500;

/** Suspensions `GET …?status=all` lists at most. */
export const LISTED_SUSPENSIONS = 200;

/** What every refused start says. */
export function suspendedMessage(workspaceName: string): string {
  return `${workspaceName} is suspended, so its agents can't start runs. Its files are as they were.`;
}

/** What a refused change says: an edit over the API, a plugin call, an MCP tool call. */
export function suspendedChangeMessage(workspaceName: string): string {
  return `${workspaceName} is suspended, so nothing in it can be changed here and its agents can't start runs or use tools. Its files are as they were, and sync still works.`;
}

/** The summary of a run that ended before any runner read it. */
export function stoppedBeforeStartSummary(workspaceName: string): string {
  return `Stopped before it started: ${workspaceName} is suspended.`;
}

export type Query = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

export interface SuspensionPerson {
  userId: string | null;
  name: string;
}

export interface SuspensionView {
  id: string;
  workspace: { id: string; name: string; slug: string };
  reason: string;
  suspendedAt: Date;
  suspendedBy: SuspensionPerson;
  source: SuspensionSource;
  liftedAt: Date | null;
  liftedBy: SuspensionPerson | null;
  liftSource: SuspensionSource | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SELECT_VIEW = `SELECT s."id", s."reason", s."suspended_at", s."suspended_by", s."suspended_by_name", s."source",
  s."lifted_at", s."lifted_by", s."lifted_by_name", s."lift_source", w."id" AS "workspace_id", w."name" AS "workspace_name", w."slug" AS "workspace_slug"
  FROM "workspace_suspensions" s JOIN "workspaces" w ON w."id" = s."workspace_id"`;

function viewOf(row: Record<string, unknown>): SuspensionView {
  const at = (value: unknown) => (value instanceof Date ? value : new Date(String(value)));
  return {
    id: String(row.id),
    workspace: { id: String(row.workspace_id), name: String(row.workspace_name), slug: String(row.workspace_slug) },
    reason: String(row.reason),
    suspendedAt: at(row.suspended_at),
    suspendedBy: { userId: (row.suspended_by as string | null) ?? null, name: String(row.suspended_by_name) },
    source: row.source as SuspensionSource,
    liftedAt: row.lifted_at ? at(row.lifted_at) : null,
    liftedBy: row.lifted_at ? { userId: (row.lifted_by as string | null) ?? null, name: String(row.lifted_by_name ?? OPERATOR_NAME) } : null,
    liftSource: (row.lift_source as SuspensionSource | null) ?? null,
  };
}

/** A workspace by its id, or by one of its slugs, old ones included. */
export async function findWorkspace(query: Query, idOrSlug: string): Promise<{ id: string; name: string; slug: string } | null> {
  const key = idOrSlug.trim().toLowerCase();
  if (!key) return null;
  const rows = UUID.test(key)
    ? await query(`SELECT "id", "name", "slug" FROM "workspaces" WHERE "id" = $1`, [key])
    : await query(
        `SELECT w."id", w."name", w."slug" FROM "workspaces" w WHERE w."slug" = $1
         OR w."id" = (SELECT "workspace_id" FROM "workspace_slugs" WHERE "slug" = $1) LIMIT 1`,
        [key],
      );
  const row = rows[0];
  return row ? { id: String(row.id), name: String(row.name), slug: String(row.slug) } : null;
}

/** The workspace's suspension now, or null. */
export async function activeSuspension(query: Query, workspaceId: string): Promise<SuspensionView | null> {
  const rows = await query(`${SELECT_VIEW} WHERE s."workspace_id" = $1 AND s."lifted_at" IS NULL`, [workspaceId]);
  return rows[0] ? viewOf(rows[0]) : null;
}

/** Suspends a workspace: null when it is suspended already (one live suspension per workspace, by its index). */
export async function insertSuspension(
  query: Query,
  input: { workspaceId: string; reason: string; by: SuspensionPerson; source: SuspensionSource },
): Promise<SuspensionView | null> {
  const rows = await query(
    `INSERT INTO "workspace_suspensions" ("workspace_id", "reason", "suspended_by", "suspended_by_name", "source")
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT ("workspace_id") WHERE "lifted_at" IS NULL DO NOTHING RETURNING "id"`,
    [input.workspaceId, input.reason, input.by.userId, input.by.name, input.source],
  );
  if (!rows[0]) return null;
  return activeSuspension(query, input.workspaceId);
}

/** Lifts a workspace's suspension: the lifted one, or null when it wasn't suspended. */
export async function liftSuspension(query: Query, workspaceId: string, by: SuspensionPerson, source: SuspensionSource): Promise<SuspensionView | null> {
  const rows = await query(
    `UPDATE "workspace_suspensions" SET "lifted_at" = now(), "lifted_by" = $2, "lifted_by_name" = $3, "lift_source" = $4
     WHERE "workspace_id" = $1 AND "lifted_at" IS NULL RETURNING "id"`,
    [workspaceId, by.userId, by.name, source],
  );
  const id = (Array.isArray(rows[0]) ? (rows[0] as Array<Record<string, unknown>>)[0] : rows[0])?.id;
  if (!id) return null;
  const lifted = await query(`${SELECT_VIEW} WHERE s."id" = $1`, [id]);
  return lifted[0] ? viewOf(lifted[0]) : null;
}

/** The suspended workspaces, or the last LISTED_SUSPENSIONS suspensions with lifted ones, newest first. */
export async function listSuspensions(query: Query, all: boolean): Promise<SuspensionView[]> {
  const rows = await query(`${SELECT_VIEW} ${all ? '' : 'WHERE s."lifted_at" IS NULL'} ORDER BY s."suspended_at" DESC, s."id" LIMIT ${LISTED_SUSPENSIONS}`);
  return rows.map(viewOf);
}

/** The log line of a suspend or a lift: one JSON object. */
export function suspensionLogLine(event: 'workspace.suspended' | 'workspace.resumed', view: SuspensionView): string {
  const lifted = event === 'workspace.resumed';
  return JSON.stringify({
    event,
    workspaceId: view.workspace.id,
    slug: view.workspace.slug,
    by: lifted ? view.liftedBy : view.suspendedBy,
    source: lifted ? view.liftSource : view.source,
    reason: view.reason,
    at: (lifted ? view.liftedAt : view.suspendedAt)?.toISOString(),
  });
}
