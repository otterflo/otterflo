import { describe, expect, it } from "vitest";
import { sourcesSnippet } from "@/features/runners/setup-commands";
import type { SourceCheck } from "../api";
import {
  isMissingSettings,
  parseRunnerAddress,
  RUNNER_ADDRESS_EXAMPLE,
  runnerCheckRows,
  runnerProblem,
  runnerSettings,
  sourceRunnerState,
} from "../runner-source";

const id = "7d0c2f4e-1b2a-4c3d-9e8f-0a1b2c3d4e5f";
const context = { runnerName: "Priya’s Mac", sourceId: id, user: "otterflo_reader", schemas: ["public"], enforcement: "checker" as const, running: false };
const ready: SourceCheck = { status: "ready", message: "Connected as otterflo_reader, read-only.", problems: [], warnings: [], serverVersion: "16.4", tables: 6 };
const missing = `This runner has no settings for the source ${id}. Add it to its sources file.`;

describe("a runner's address", () => {
  it("reads host, port, database, login and sslmode, with no password", () => {
    expect(parseRunnerAddress(RUNNER_ADDRESS_EXAMPLE)).toEqual({
      host: "db.internal",
      port: 5432,
      database: "prod",
      user: "otterflo_reader",
      password: null,
      sslMode: "require",
    });
  });

  it("refuses a password: it stays on the machine", () => {
    const parsed = parseRunnerAddress("postgresql://otterflo_reader:s3cret@db.internal/prod");
    expect(parsed).toEqual({ problem: expect.stringMatching(/^Leave the password out/) });
  });

  it("shows an example without a password when it can't read it", () => {
    const parsed = parseRunnerAddress("db.internal");
    expect("problem" in parsed && parsed.problem).toContain("postgresql://otterflo_reader@db.example.com");
  });
});

describe("the sources file entry", () => {
  it("names the password's variable after the source, and keys the entry by its id", () => {
    const parsed = parseRunnerAddress(RUNNER_ADDRESS_EXAMPLE);
    if ("problem" in parsed) throw new Error(parsed.problem);
    const settings = runnerSettings(parsed, "prod database");
    expect(settings).toEqual({
      host: "db.internal",
      port: 5432,
      database: "prod",
      user: "otterflo_reader",
      passwordEnv: "PROD_DATABASE_PASSWORD",
      sslMode: "require",
    });
    const snippet = sourcesSnippet(id, settings);
    expect(JSON.parse(snippet)).toEqual({ sources: { [id]: settings } });
  });

  it("falls back to the database's name for the variable", () => {
    const parsed = parseRunnerAddress("postgresql://reader@warehouse.internal:6432/orders_replica");
    if ("problem" in parsed) throw new Error(parsed.problem);
    expect(runnerSettings(parsed, "").passwordEnv).toBe("ORDERS_REPLICA_PASSWORD");
  });
});

describe("the runner's checks", () => {
  it("waits with the three rows before a check", () => {
    const rows = runnerCheckRows(null, context);
    expect(rows.map((row) => [row.label, row.state])).toEqual([
      ["Runner has the settings", "waiting"],
      ["Reachable", "waiting"],
      ["Read-only role", "waiting"],
    ]);
    expect(rows[0]!.detail).toBe(`Priya’s Mac looks for ${id} in its sources file`);
  });

  it("shows every row running while the runner checks", () => {
    expect(runnerCheckRows(null, { ...context, running: true }).every((row) => row.state === "running")).toBe(true);
  });

  it("fails the first row when the runner has no entry for the source", () => {
    const rows = runnerCheckRows({ ...ready, status: "unreachable", message: missing, problems: [missing] }, context);
    expect(isMissingSettings(missing)).toBe(true);
    expect(rows.map((row) => row.state)).toEqual(["failed", "waiting", "waiting"]);
    expect(rows[0]!.detail).toContain("has no entry for");
  });

  it("fails the first row when the runner refused the test (offline or removed)", () => {
    const refused = "The runner Priya’s Mac is offline, so prod database can't be read.";
    const rows = runnerCheckRows(null, { ...context, refused });
    expect(rows[0]).toMatchObject({ id: "settings", state: "failed", detail: refused });
    expect(rows.slice(1).every((row) => row.state === "waiting")).toBe(true);
  });

  it("passes the settings and fails Reachable when the database can't be reached", () => {
    const message = "Can't reach db.internal:5432: connection refused.";
    const rows = runnerCheckRows({ ...ready, status: "unreachable", message, problems: [message] }, context);
    expect(rows.map((row) => [row.id, row.state])).toEqual([
      ["settings", "ok"],
      ["reachable", "failed"],
      ["read-only", "waiting"],
      ["tables", "waiting"],
    ]);
    expect(rows[2]!.label).toBe("Read-only role");
  });

  it("reads as W104 once everything passed: three rows, from the runner", () => {
    const rows = runnerCheckRows(ready, context);
    expect(rows.map((row) => [row.label, row.state, row.detail])).toEqual([
      ["Runner has the settings", "ok", `Priya’s Mac found ${id} in its sources file`],
      ["Reachable", "ok", "Postgres 16.4 · from Priya’s Mac"],
      ["Read-only role", "ok", "otterflo_reader can only read"],
    ]);
  });

  it("keeps the tables row when it has something to say", () => {
    const rows = runnerCheckRows({ ...ready, tables: 0 }, context);
    expect(rows.at(-1)).toMatchObject({ id: "tables", state: "warning" });
  });
});

describe("a source's runner", () => {
  const runner = { id: "r-1", name: "Priya’s Mac", status: "online" as const };
  const source = { runner, status: "ready" as const, statusMessage: null };

  it("is none for a connection Otterflo keeps", () => {
    expect(sourceRunnerState({ ...source, runner: null })).toBe("none");
  });

  it("is removed when the API says so, for everyone", () => {
    const removed = {
      runner: { ...runner, status: "offline" as const },
      status: "unreachable" as const,
      statusMessage: "The runner Priya’s Mac was removed. Give this source another runner or a connection.",
    };
    expect(sourceRunnerState(removed)).toBe("removed");
    expect(runnerProblem(removed, "removed")).toBe("Its runner, Priya’s Mac, was removed");
  });

  it("is removed when an owner's runners list no longer has it", () => {
    expect(sourceRunnerState(source, { loaded: true, ids: ["r-2"] })).toBe("removed");
    expect(sourceRunnerState(source, { loaded: false, ids: [] })).toBe("ok");
  });

  it("is offline when its runner went quiet", () => {
    const offline = { ...source, runner: { ...runner, status: "offline" as const } };
    expect(sourceRunnerState(offline, { loaded: true, ids: ["r-1"] })).toBe("offline");
    expect(runnerProblem(offline, "offline")).toBe("Its runner, Priya’s Mac, is offline");
    expect(runnerProblem(source, "ok")).toBeNull();
  });
});
