/**
 * Data sources through the product API (contracts/data-sources.md): the sources a person can
 * query, their schema as that person's audience sees it, queries, and for owners and admins the
 * connection, the connection test, audiences and column rules.
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { env } from "@/env";
import { api } from "@/lib/api";
import { errorFromResponse, networkError } from "@/lib/http/errors";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const src = (sourceId: string) => `/v1/plugins/databases/${encodeURIComponent(sourceId)}`;

// Types -----------------------------------------------------------------------------------

export type SourceStatus = "untested" | "ready" | "warning" | "refused" | "unreachable";
export type SslMode = "disable" | "prefer" | "require";
export type Enforcement = "checker" | "database";
export type Level = "visible" | "masked" | "hidden";
export type Mask = "email" | "phone" | "card" | "name" | "full";

export const LEVELS: readonly Level[] = ["visible", "masked", "hidden"];
export const MASKS: readonly Mask[] = ["email", "phone", "card", "name", "full"];

export interface SourceConnection {
  host: string;
  port: number;
  database: string;
  user: string;
  sslMode: SslMode;
  hasPassword: boolean;
}

/** The remote runner a source is served by. */
export interface SourceRunner {
  id: string;
  name: string;
  status: "online" | "offline";
}

/** `id` is null for the default audience. */
export interface AudienceRef {
  id: string | null;
  name: string;
}

export interface Source {
  id: string;
  workspaceId: string;
  kind: "postgres";
  name: string;
  teamId: string;
  folder: { teamId: string; name: string; rootId: string };
  /** Owners and admins only. Null for a source a remote runner serves: its settings live on that machine. */
  connection?: SourceConnection | null;
  /** The remote runner that serves it (contracts/remote-runners.md, "Sources on a runner"), or null. */
  runner?: SourceRunner | null;
  schemas: string[];
  enforcement: Enforcement;
  status: SourceStatus;
  statusMessage: string | null;
  checkedAt: string | null;
  tables: number;
  /** The caller's audience. */
  audience: AudienceRef;
  createdBy: { userId: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface SourceCheck {
  status: SourceStatus;
  message: string | null;
  problems: string[];
  warnings: string[];
  serverVersion: string | null;
  tables: number;
}

export interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  access: "visible" | "masked";
  mask?: Mask;
}

export interface SchemaTable {
  schema: string;
  name: string;
  kind: string;
  rows: number;
  columns: SchemaColumn[];
}

/** The tables as the caller's audience sees them: hidden columns, and empty tables, left out. */
export interface SourceSchema {
  audience: AudienceRef;
  tables: SchemaTable[];
}

export interface Audience {
  id: string;
  name: string;
  teamIds: string[];
  dbRole: string | null;
}

export interface Suggestion {
  access: "masked";
  mask: Mask;
  defaultAccess: "hidden";
  reason: string;
}

export interface RulesColumn {
  name: string;
  type: string;
  /** The default audience's level: never masked. */
  default: "visible" | "hidden";
  audiences: Record<string, Level>;
  mask: Mask;
  suggestion: Suggestion | null;
}

export interface RulesTable {
  schema: string;
  name: string;
  kind: string;
  /** Approximate, from the last introspection. Older APIs leave it out. */
  rows?: number;
  columns: RulesColumn[];
}

export interface SourceRules {
  audiences: Audience[];
  defaultAudience: { dbRole: string };
  tables: RulesTable[];
}

/** One column's change, as `PATCH /rules` takes it. */
export interface RulesPatchColumn {
  schema: string;
  table: string;
  column: string;
  default?: "visible" | "hidden";
  audiences?: Record<string, Level>;
  mask?: Mask;
}

export interface QueryColumn {
  name: string | null;
  type: string | null;
  masked: boolean;
}

export interface QueryResult {
  columns: QueryColumn[];
  rows: unknown[][];
  rowCount: number;
  truncated: boolean;
  audience: AudienceRef;
  elapsedMs: number;
}

export interface ConnectionInput {
  host: string;
  port?: number;
  database: string;
  user: string;
  /** Left out keeps the saved one; null removes it. */
  password?: string | null;
  sslMode?: SslMode;
}

/** A connection Otterflo keeps, or `runnerId` and no connection for a source a remote runner serves. */
export interface CreateSourceInput {
  name: string;
  kind: "postgres";
  teamId: string;
  connection?: ConnectionInput;
  runnerId?: string;
  schemas?: string[];
}

export interface UpdateSourceInput {
  name?: string;
  teamId?: string;
  connection?: Partial<ConnectionInput>;
  /** Another runner; or null, with a connection, to have Otterflo keep it. Sets it back to untested. */
  runnerId?: string | null;
  schemas?: string[];
  enforcement?: Enforcement;
  defaultDbRole?: string;
}

export interface AudienceInput {
  id?: string;
  name: string;
  teamIds: string[];
  dbRole?: string | null;
}

// Queries ---------------------------------------------------------------------------------

export const sourceKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "sources"] as const,
  source: (sourceId: string) => ["sources", sourceId] as const,
  schema: (sourceId: string) => ["sources", sourceId, "schema"] as const,
  rules: (sourceId: string) => ["sources", sourceId, "rules"] as const,
  setupScript: (sourceId: string) => ["sources", sourceId, "setup-script"] as const,
  rows: (sourceId: string, sql: string) => ["sources", sourceId, "rows", sql] as const,
};

/** The sources whose folder the caller can read, by name. */
export const sourcesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: sourceKeys.all(workspaceId),
    queryFn: () => api.request<Source[]>("GET", `${ws(workspaceId)}/plugins/databases`),
    staleTime: 30_000,
  });

export const sourceQuery = (sourceId: string) =>
  queryOptions({ queryKey: sourceKeys.source(sourceId), queryFn: () => api.request<Source>("GET", src(sourceId)) });

export const schemaQuery = (sourceId: string) =>
  queryOptions({
    queryKey: sourceKeys.schema(sourceId),
    queryFn: () => api.request<SourceSchema>("GET", `${src(sourceId)}/schema`),
    staleTime: 30_000,
  });

/** Owners and admins. */
export const rulesQuery = (sourceId: string) =>
  queryOptions({ queryKey: sourceKeys.rules(sourceId), queryFn: () => api.request<SourceRules>("GET", `${src(sourceId)}/rules`) });

/** A `text/plain` answer, such as the setup script. The API client reads JSON only. */
async function requestText(path: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(env.apiUrl + path, { credentials: "include", headers: { Accept: "text/plain" } });
  } catch (cause) {
    throw networkError("api", cause);
  }
  if (!response.ok) throw await errorFromResponse("api", response);
  return response.text();
}

/** Owners and admins: the SQL for database roles and masked views. */
export const setupScriptQuery = (sourceId: string) =>
  queryOptions({
    queryKey: sourceKeys.setupScript(sourceId),
    queryFn: () => requestText(`${src(sourceId)}/setup-script`),
    retry: false,
  });

/** A page of a table, as the caller's audience sees it. Kept for a minute: each page is a query. */
export const rowsQuery = (sourceId: string, sql: string, maxRows: number) =>
  queryOptions({
    queryKey: sourceKeys.rows(sourceId, sql),
    queryFn: () => runQuery(sourceId, sql, maxRows),
    staleTime: 60_000,
    retry: false,
  });

export const runQuery = (sourceId: string, sql: string, maxRows?: number) =>
  api.request<QueryResult>("POST", `${src(sourceId)}/query`, { sql, ...(maxRows ? { maxRows } : {}) });

// Mutations -------------------------------------------------------------------------------

/** Puts a changed source into the list and its own cache. */
function useStoreSource(workspaceId: string) {
  const queryClient = useQueryClient();
  return (source: Source) => {
    queryClient.setQueryData<Source>(sourceKeys.source(source.id), source);
    queryClient.setQueryData<Source[]>(sourceKeys.all(workspaceId), (list) => {
      if (!list) return list;
      const next = list.some((item) => item.id === source.id) ? list.map((item) => (item.id === source.id ? source : item)) : [...list, source];
      return next.sort((a, b) => a.name.localeCompare(b.name));
    });
  };
}

export function useCreateSource(workspaceId: string) {
  const store = useStoreSource(workspaceId);
  return useMutation({
    mutationFn: (input: CreateSourceInput) => api.request<Source>("POST", `${ws(workspaceId)}/plugins/databases`, input),
    onSuccess: store,
  });
}

export function useUpdateSource(workspaceId: string) {
  const store = useStoreSource(workspaceId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ sourceId, ...input }: UpdateSourceInput & { sourceId: string }) =>
      api.request<Source>("PATCH", src(sourceId), input),
    onSuccess: (source) => {
      store(source);
      void queryClient.invalidateQueries({ queryKey: sourceKeys.setupScript(source.id) });
    },
  });
}

export function useDeleteSource(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sourceId: string) => api.request<void>("DELETE", src(sourceId)),
    onSuccess: (_, sourceId) => {
      queryClient.setQueryData<Source[]>(sourceKeys.all(workspaceId), (list) => list?.filter((item) => item.id !== sourceId));
      queryClient.removeQueries({ queryKey: sourceKeys.source(sourceId) });
    },
  });
}

/** Runs the connection test; the source comes back with its new status and tables. */
export function useTestSource(workspaceId: string) {
  const store = useStoreSource(workspaceId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sourceId: string) => api.request<{ source: Source; check: SourceCheck }>("POST", `${src(sourceId)}/test`),
    onSuccess: ({ source }) => {
      store(source);
      for (const key of [sourceKeys.schema(source.id), sourceKeys.rules(source.id), sourceKeys.setupScript(source.id)]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
}

export function usePutAudiences(sourceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (audiences: AudienceInput[]) => api.request<Audience[]>("PUT", `${src(sourceId)}/audiences`, { audiences }),
    onSuccess: () => {
      // New audiences start with the default audience's levels: the rules change too.
      void queryClient.invalidateQueries({ queryKey: sourceKeys.rules(sourceId) });
      void queryClient.invalidateQueries({ queryKey: ["sources", sourceId] });
    },
  });
}

export function usePatchRules(sourceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (columns: RulesPatchColumn[]) => api.request<SourceRules>("PATCH", `${src(sourceId)}/rules`, { columns }),
    onSuccess: (rules) => {
      queryClient.setQueryData(sourceKeys.rules(sourceId), rules);
      void queryClient.invalidateQueries({ queryKey: sourceKeys.schema(sourceId) });
      void queryClient.invalidateQueries({ queryKey: sourceKeys.setupScript(sourceId) });
      void queryClient.invalidateQueries({ queryKey: ["sources", sourceId, "rows"] });
    },
  });
}
