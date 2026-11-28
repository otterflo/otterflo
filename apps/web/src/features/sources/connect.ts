/**
 * Connecting a database (W37): the connection string, the connection test's result as rows, and
 * a source's status in words. contracts/data-sources.md, "The source" and "Connection test".
 */
import type { ConnectionInput, Enforcement, SourceCheck, SourceConnection, SourceStatus, SslMode } from "./api";

// Connection strings -----------------------------------------------------------------------

export interface ParsedConnection {
  host: string;
  port: number;
  database: string;
  user: string;
  /** Null when the string has none: the saved one stays. */
  password: string | null;
  sslMode: SslMode;
}

const SSL_MODES: Record<string, SslMode> = {
  disable: "disable",
  allow: "prefer",
  prefer: "prefer",
  require: "require",
  // The runner checks the certificate against the system's roots only when it requires TLS.
  "verify-ca": "require",
  "verify-full": "require",
};

const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/**
 * Reads `postgresql://user:password@host:5432/database?sslmode=require`. Returns the problem as a
 * sentence when it can't.
 */
export function parseConnectionString(text: string): ParsedConnection | { problem: string } {
  const value = text.trim();
  const example = "Paste a connection string, such as postgresql://otterflo_reader:password@db.example.com:5432/prod.";
  if (!value) return { problem: example };
  const match = /^(postgres(?:ql)?):\/\/(?:([^:@/?#]*)(?::([^@/?#]*))?@)?(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?(?:\/([^?#]*))?(?:\?([^#]*))?$/i.exec(value);
  if (!match) return { problem: example };
  const [, , user = "", password, host = "", port, database = "", query = ""] = match;
  if (!user) return { problem: "Add the user to sign in as: postgresql://user:password@host/database." };
  if (!decode(database)) return { problem: "Add the database's name after the host: postgresql://user@host/database." };
  const portNumber = port ? Number(port) : 5432;
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) return { problem: "The port must be between 1 and 65535." };
  const params = new URLSearchParams(query);
  const mode = params.get("sslmode")?.toLowerCase();
  if (mode && !(mode in SSL_MODES)) return { problem: `${mode} isn't an sslmode. Use disable, prefer or require.` };
  return {
    host: decode(host),
    port: portNumber,
    database: decode(database),
    user: decode(user),
    password: password === undefined ? null : decode(password),
    sslMode: mode ? SSL_MODES[mode]! : "prefer",
  };
}

/** A saved connection as a string, its password shown as dots when there is one. */
export function formatConnection(connection: Pick<SourceConnection, "host" | "port" | "database" | "user" | "sslMode"> & { hasPassword?: boolean }): string {
  const enc = (part: string) => encodeURIComponent(part);
  const auth = `${enc(connection.user)}${connection.hasPassword ? ":••••••" : ""}`;
  const port = connection.port === 5432 ? "" : `:${connection.port}`;
  const ssl = connection.sslMode === "prefer" ? "" : `?sslmode=${connection.sslMode}`;
  return `postgresql://${auth}@${connection.host}${port}/${enc(connection.database)}${ssl}`;
}

/** The password in a typed string is never shown again: the field keeps it out of sight. */
export function hidePassword(text: string): string {
  return text.replace(/^(postgres(?:ql)?:\/\/[^:@/?#]*:)([^@/?#]*)(@)/i, (_, start: string, password: string, at: string) =>
    password === "••••••" ? `${start}${password}${at}` : `${start}••••••${at}`,
  );
}

/** What `POST …/plugins/databases` and `PATCH` take. A string whose password is the dots keeps the saved one. */
export function connectionInput(parsed: ParsedConnection): ConnectionInput {
  return {
    host: parsed.host,
    port: parsed.port,
    database: parsed.database,
    user: parsed.user,
    sslMode: parsed.sslMode,
    ...(parsed.password !== null && parsed.password !== "••••••" ? { password: parsed.password } : {}),
  };
}

/** A problem with a source's name, or null. */
export function sourceNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Name it, as it shows in the tree.";
  if (trimmed.length > 80) return "Use at most 80 characters.";
  return null;
}

// Identifiers --------------------------------------------------------------------------------

const RESERVED = new Set([
  "all", "and", "any", "as", "asc", "both", "case", "cast", "check", "column", "constraint", "create", "default", "desc",
  "distinct", "do", "else", "end", "except", "false", "for", "foreign", "from", "grant", "group", "having", "in", "into",
  "is", "join", "leading", "limit", "not", "null", "offset", "on", "only", "or", "order", "primary", "references",
  "select", "table", "then", "to", "true", "union", "unique", "user", "using", "when", "where", "window", "with",
]);

/** A name as Postgres reads it: bare when it can be, quoted otherwise. */
export function sqlName(name: string): string {
  return /^[a-z_][a-z0-9_]*$/.test(name) && !RESERVED.has(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

/** The statement that takes a login's write rights away, for its owner to run. */
export function revokeSql(user: string, schemas: readonly string[]): string {
  const list = (schemas.length ? schemas : ["public"]).map(sqlName).join(", ");
  return `REVOKE INSERT, UPDATE, DELETE, TRUNCATE\n  ON ALL TABLES IN SCHEMA ${list} FROM ${sqlName(user)};`;
}

// The connection test ---------------------------------------------------------------------------

export type CheckState = "ok" | "warning" | "failed" | "running" | "waiting";

export interface CheckRow {
  /** `settings`: a runner-served source's entry in the runner's sources file (W104). */
  id: "settings" | "reachable" | "read-only" | "roles" | "rights" | "tables";
  label: string;
  state: CheckState;
  /** One line at the right of the label. */
  detail: string;
  /** More sentences under it. */
  notes?: string[];
  /** SQL for the owner to run, shown with Copy. */
  sql?: string;
}

type Kind = "login-writes" | "read-only" | "roles" | "rights";

/** Which row a problem or warning of the API belongs to (apps/api/src/sources/lib/status.ts). */
export function sentenceKind(sentence: string): Kind {
  if (/^This login can write\./.test(sentence)) return "login-writes";
  if (/^The role .+ can write\./.test(sentence) || /Run the setup script/.test(sentence)) return "roles";
  if (/superuser|replication right|aren't read-only/.test(sentence)) return "read-only";
  return "rights";
}

export interface CheckContext {
  user: string;
  schemas: readonly string[];
  enforcement: Enforcement;
  /** The test is running now. */
  running: boolean;
}

/**
 * The rows of the Checks step: can it connect, is every session read-only, (under database roles)
 * are the audiences' roles in place, other rights, and the tables found.
 */
export function checkRows(check: SourceCheck | null, context: CheckContext): CheckRow[] {
  const pending = (id: CheckRow["id"], label: string, detail: string): CheckRow => ({
    id,
    label,
    state: context.running ? "running" : "waiting",
    detail: context.running ? "Checking" : detail,
  });
  const rolesRow = context.enforcement === "database";
  if (!check || check.status === "untested") {
    return [
      pending("reachable", "Reachable", "Not checked yet"),
      pending("read-only", "Read-only", "Every session must be read-only"),
      ...(rolesRow ? [pending("roles", "Audience roles", "From the setup script")] : []),
      pending("tables", "Tables", `Reads ${context.schemas.join(", ") || "public"}`),
    ];
  }
  if (check.status === "unreachable") {
    const skipped = (id: CheckRow["id"], label: string): CheckRow => ({ id, label, state: "waiting", detail: "Checked once it connects" });
    return [
      { id: "reachable", label: "Reachable", state: "failed", detail: check.message ?? "Otterflo couldn't connect." },
      skipped("read-only", "Read-only"),
      ...(rolesRow ? [skipped("roles", "Audience roles")] : []),
      skipped("tables", "Tables"),
    ];
  }

  const sentences = [...check.problems.map((text) => ({ text, failed: true })), ...check.warnings.map((text) => ({ text, failed: false }))];
  const of = (kind: Kind) => sentences.filter((sentence) => sentenceKind(sentence.text) === kind);
  const rowFor = (id: CheckRow["id"], label: string, found: typeof sentences, okDetail: string): CheckRow => {
    if (found.length === 0) return { id, label, state: "ok", detail: okDetail };
    const failed = found.some((sentence) => sentence.failed);
    const [first, ...rest] = found;
    return { id, label, state: failed ? "failed" : "warning", detail: first!.text, ...(rest.length ? { notes: rest.map((s) => s.text) } : {}) };
  };

  const rows: CheckRow[] = [
    { id: "reachable", label: "Reachable", state: "ok", detail: check.serverVersion ? `Postgres ${check.serverVersion}` : "Connected" },
  ];
  const readOnly = rowFor("read-only", "Read-only", of("read-only"), `Every session ${context.user} opens is read-only`);
  const writes = of("login-writes");
  if (writes.length && readOnly.state === "ok") {
    rows.push({
      id: "read-only",
      label: "Read-only",
      state: "warning",
      detail: writes[0]!.text,
      notes: ["Run it as the database owner to take the rights away. Until then, Otterflo opens every session read-only."],
      sql: revokeSql(context.user, context.schemas),
    });
  } else {
    rows.push(readOnly);
  }
  if (rolesRow) rows.push(rowFor("roles", "Audience roles", of("roles"), "Each audience's role and views are in place"));
  const rights = of("rights");
  if (rights.length) rows.push(rowFor("rights", "Other rights", rights, ""));
  rows.push(
    check.tables > 0
      ? { id: "tables", label: "Tables", state: "ok", detail: `${check.tables} ${check.tables === 1 ? "table" : "tables"} in ${context.schemas.join(", ")}` }
      : { id: "tables", label: "Tables", state: "warning", detail: `No tables in ${context.schemas.join(", ")}. Check the schemas, or the login's USAGE on them.` },
  );
  return rows;
}

/** "3 of 4 done" while checks run, or what they came to. */
export function checksSummary(rows: readonly CheckRow[]): string {
  const done = rows.filter((row) => row.state === "ok" || row.state === "warning" || row.state === "failed").length;
  if (rows.some((row) => row.state === "running")) return "Checking";
  if (done === 0) return "Not checked yet";
  const failed = rows.filter((row) => row.state === "failed").length;
  const warned = rows.filter((row) => row.state === "warning").length;
  if (failed) return `${failed} ${failed === 1 ? "check" : "checks"} failed`;
  if (warned) return `Passed, ${warned} ${warned === 1 ? "warning" : "warnings"}`;
  return "All checks passed";
}

// Status --------------------------------------------------------------------------------------

/** A source can be queried once its last test passed, with or without a warning. */
export const isQueryable = (status: SourceStatus) => status === "ready" || status === "warning";

export function statusLabel(status: SourceStatus): string {
  switch (status) {
    case "ready":
      return "Ready";
    case "warning":
      return "Ready, with a warning";
    case "untested":
      return "Not tested";
    case "refused":
      return "Refused";
    case "unreachable":
      return "Can't connect";
  }
}

export type Tone = "success" | "warning" | "destructive" | "muted";

export function statusTone(status: SourceStatus): Tone {
  switch (status) {
    case "ready":
      return "success";
    case "warning":
      return "warning";
    case "untested":
      return "muted";
    case "refused":
    case "unreachable":
      return "destructive";
  }
}
