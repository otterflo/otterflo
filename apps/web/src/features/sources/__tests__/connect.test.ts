import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import type { SourceCheck } from "../api";
import {
  checkRows,
  checksSummary,
  connectionInput,
  formatConnection,
  hidePassword,
  isQueryable,
  parseConnectionString,
  revokeSql,
  sentenceKind,
  sourceNameProblem,
  sqlName,
  statusLabel,
} from "../connect";
import { describeError, queryErrorText, savedCheck } from "../errors";

const ready: SourceCheck = { status: "ready", message: "Connected as otterflo_reader, read-only.", problems: [], warnings: [], serverVersion: "18.1", tables: 6 };
const context = { user: "otterflo_reader", schemas: ["public"], enforcement: "checker" as const, running: false };

describe("connection strings", () => {
  it("reads every part, with defaults for the port and sslmode", () => {
    expect(parseConnectionString("postgresql://otterflo_reader:s3cret@db.fernway.example:6543/prod?sslmode=require")).toEqual({
      host: "db.fernway.example",
      port: 6543,
      database: "prod",
      user: "otterflo_reader",
      password: "s3cret",
      sslMode: "require",
    });
    expect(parseConnectionString("postgres://reader@10.0.0.5/analytics")).toMatchObject({ port: 5432, password: null, sslMode: "prefer" });
    expect(parseConnectionString("postgresql://r:p%40ss@[::1]:5432/db?sslmode=verify-full")).toMatchObject({ host: "[::1]", password: "p@ss", sslMode: "require" });
  });

  it("says what is missing", () => {
    expect(parseConnectionString("")).toEqual({ problem: expect.stringContaining("Paste a connection string") });
    expect(parseConnectionString("mysql://a@b/c")).toEqual({ problem: expect.stringContaining("Paste a connection string") });
    expect(parseConnectionString("postgresql://db.example/prod")).toEqual({ problem: expect.stringContaining("Add the user") });
    expect(parseConnectionString("postgresql://reader@db.example")).toEqual({ problem: expect.stringContaining("database's name") });
    expect(parseConnectionString("postgresql://reader@db.example:99999/prod")).toEqual({ problem: "The port must be between 1 and 65535." });
    expect(parseConnectionString("postgresql://reader@db.example/prod?sslmode=sometimes")).toEqual({ problem: expect.stringContaining("isn't an sslmode") });
  });

  it("never shows a password again, and keeps the saved one when the string has only its dots", () => {
    const saved = formatConnection({ host: "db.fernway.example", port: 5432, database: "prod", user: "otterflo_reader", sslMode: "prefer", hasPassword: true });
    expect(saved).toBe("postgresql://otterflo_reader:••••••@db.fernway.example/prod");
    expect(hidePassword("postgresql://reader:hunter2@db/prod")).toBe("postgresql://reader:••••••@db/prod");
    expect(hidePassword("postgresql://reader@db/prod")).toBe("postgresql://reader@db/prod");
    const again = parseConnectionString(saved);
    if ("problem" in again) throw new Error(again.problem);
    expect(connectionInput(again)).toEqual({ host: "db.fernway.example", port: 5432, database: "prod", user: "otterflo_reader", sslMode: "prefer" });
    const typed = parseConnectionString("postgresql://otterflo_reader:new-one@db.fernway.example/prod?sslmode=disable");
    if ("problem" in typed) throw new Error(typed.problem);
    expect(connectionInput(typed)).toMatchObject({ password: "new-one", sslMode: "disable" });
    expect(formatConnection({ host: "h", port: 5433, database: "d", user: "u", sslMode: "disable" })).toBe("postgresql://u@h:5433/d?sslmode=disable");
  });

  it("checks a source's name", () => {
    expect(sourceNameProblem("  ")).toBe("Name it, as it shows in the tree.");
    expect(sourceNameProblem("x".repeat(81))).toBe("Use at most 80 characters.");
    expect(sourceNameProblem("prod database")).toBeNull();
  });
});

describe("the REVOKE for a login that can write", () => {
  it("quotes names only when Postgres needs it", () => {
    expect(sqlName("otterflo_reader")).toBe("otterflo_reader");
    expect(sqlName("Reader")).toBe('"Reader"');
    expect(sqlName("user")).toBe('"user"');
    expect(revokeSql("demo_writer", ["public", "Sales"])).toBe('REVOKE INSERT, UPDATE, DELETE, TRUNCATE\n  ON ALL TABLES IN SCHEMA public, "Sales" FROM demo_writer;');
  });
});

describe("the connection test as rows", () => {
  it("waits, then shows each check running", () => {
    expect(checkRows(null, context).map((row) => [row.id, row.state])).toEqual([
      ["reachable", "waiting"],
      ["read-only", "waiting"],
      ["tables", "waiting"],
    ]);
    expect(checkRows(null, { ...context, running: true }).every((row) => row.state === "running")).toBe(true);
    expect(checkRows(null, { ...context, enforcement: "database" }).map((row) => row.id)).toContain("roles");
  });

  it("passes a read-only login", () => {
    const rows = checkRows(ready, context);
    expect(rows.map((row) => [row.id, row.state, row.detail])).toEqual([
      ["reachable", "ok", "Postgres 18.1"],
      ["read-only", "ok", "Every session otterflo_reader opens is read-only"],
      ["tables", "ok", "6 tables in public"],
    ]);
    expect(checksSummary(rows)).toBe("All checks passed");
  });

  it("warns about a login that can write, with the REVOKE to run, and stays queryable", () => {
    const writer: SourceCheck = {
      ...ready,
      status: "warning",
      message: "This login can write. Every query still runs read-only.",
      warnings: ["This login can write. Every query still runs read-only.", "demo_writer can create roles."],
    };
    const rows = checkRows(writer, { ...context, user: "demo_writer" });
    const readOnly = rows.find((row) => row.id === "read-only")!;
    expect(readOnly).toMatchObject({ state: "warning", detail: "This login can write. Every query still runs read-only." });
    expect(readOnly.sql).toBe("REVOKE INSERT, UPDATE, DELETE, TRUNCATE\n  ON ALL TABLES IN SCHEMA public FROM demo_writer;");
    expect(rows.find((row) => row.id === "rights")).toMatchObject({ state: "warning", detail: "demo_writer can create roles." });
    expect(checksSummary(rows)).toBe("Passed, 2 warnings");
    expect(isQueryable(writer.status)).toBe(true);
  });

  it("fails a superuser, and keeps the rest of the checks", () => {
    const superuser: SourceCheck = { ...ready, status: "refused", message: "postgres is a superuser. Connect with a role that can only read.", problems: ["postgres is a superuser. Connect with a role that can only read."] };
    const rows = checkRows(superuser, { ...context, user: "postgres" });
    expect(rows.find((row) => row.id === "read-only")).toMatchObject({ state: "failed", detail: superuser.problems[0] });
    expect(checksSummary(rows)).toBe("1 check failed");
    expect(isQueryable(superuser.status)).toBe(false);
  });

  it("puts database-role sentences on the roles row", () => {
    const roles: SourceCheck = {
      ...ready,
      status: "refused",
      problems: ["The role otterflo_finance doesn't exist. Run the setup script."],
      warnings: ["The role otterflo_support can write. Every query still runs read-only.", "The views in otterflo_default are out of date. Run the setup script again."],
    };
    const row = checkRows(roles, { ...context, enforcement: "database" }).find((r) => r.id === "roles")!;
    expect(row.state).toBe("failed");
    expect(row.notes).toHaveLength(2);
    expect(sentenceKind("This login can write. Every query still runs read-only.")).toBe("login-writes");
    expect(sentenceKind("The role otterflo_support can write. Every query still runs read-only.")).toBe("roles");
    expect(sentenceKind("Transactions of x aren't read-only, even inside BEGIN READ ONLY.")).toBe("read-only");
  });

  it("stops at an unreachable database, and says why", () => {
    const rows = checkRows({ ...ready, status: "unreachable", message: "The database refused the password for otterflo_reader.", problems: ["…"] }, context);
    expect(rows[0]).toMatchObject({ id: "reachable", state: "failed", detail: "The database refused the password for otterflo_reader." });
    expect(rows.slice(1).every((row) => row.state === "waiting")).toBe(true);
  });

  it("warns when the schemas hold no tables", () => {
    expect(checkRows({ ...ready, tables: 0 }, context).at(-1)).toMatchObject({ id: "tables", state: "warning" });
  });

  it("rebuilds a saved test from the source's status between visits", () => {
    expect(savedCheck({ status: "untested", statusMessage: null, tables: 0 })).toBeNull();
    expect(savedCheck({ status: "warning", statusMessage: "This login can write. Every query still runs read-only.", tables: 6 })).toMatchObject({
      warnings: ["This login can write. Every query still runs read-only."],
      problems: [],
    });
    expect(statusLabel("warning")).toBe("Ready, with a warning");
    expect(statusLabel("unreachable")).toBe("Can't connect");
  });
});

describe("errors from source requests", () => {
  const error = (status: number, code: string, message: string, details?: Record<string, unknown>) =>
    new ApiError("api", status, code, message, { error: { code, message, ...(details ? { details } : {}) } });

  it("tells a refused query from one to try again", () => {
    expect(describeError(error(400, "invalid", "Unknown column phone.", { reason: "check" }))).toEqual({ kind: "check", message: "Unknown column phone.", retry: false });
    expect(describeError(error(400, "invalid", "A value in the query isn't valid for its type (SQLSTATE 22P02).", { reason: "database", sqlstate: "22P02" })).kind).toBe("database");
    expect(describeError(error(400, "invalid", "The query took longer than 20 seconds, so it was stopped.", { reason: "timeout" })).retry).toBe(true);
    expect(describeError(error(409, "conflict", "Test the connection of prod database first."))).toMatchObject({ kind: "untested", retry: false });
    expect(describeError(error(403, "forbidden", "You can't open the Customer data folder, so you can't query sources in it.")).kind).toBe("forbidden");
    expect(describeError(error(503, "unavailable", "No runner answered for prod database. Try again shortly."))).toMatchObject({ kind: "unavailable", retry: true });
    expect(describeError(new ApiError("api", 0, "network_error", "Can't reach Otterflo. Check your connection."))).toMatchObject({ kind: "network", retry: true });
    expect(queryErrorText(new Error("boom"))).toBe("boom");
  });
});
