/**
 * A database a remote runner serves (W103, W104; contracts/remote-runners.md, "Sources on a
 * runner"): its settings for the runner's sources file, the checks as the runner answers them,
 * and what is wrong when its runner went offline or was removed. Plain functions, tested on their
 * own (__tests__/runner-source.test.ts).
 */
import { passwordEnvFor, type SourceSettings } from "@/features/runners/setup-commands";
import type { Source, SourceCheck } from "./api";
import { checkRows, parseConnectionString, type CheckContext, type CheckRow, type ParsedConnection } from "./connect";

/** The login the setup script names (GET /v1/plugins/databases/:id/setup-script): the API doesn't know the runner's. */
export const RUNNER_LOGIN = "otterflo_reader";

/** What the address field starts as: where the database is, as the runner's machine reaches it. No password. */
export const RUNNER_ADDRESS_EXAMPLE = `postgresql://${RUNNER_LOGIN}@db.internal:5432/prod?sslmode=require`;

/** The runner's answer when its sources file has no entry for the source. */
const MISSING_SETTINGS = /^This runner has no settings for the source (\S+?)\. Add it to its sources file\.$/;

/** Whether a check failed because the runner's sources file has no entry for the source. */
export function isMissingSettings(message: string | null | undefined): boolean {
  return MISSING_SETTINGS.test(message?.trim() ?? "");
}

/**
 * The address a runner source is typed as: a connection string with no password (the password
 * stays on the machine, in an environment variable). Returns the problem as a sentence.
 */
export function parseRunnerAddress(text: string): ParsedConnection | { problem: string } {
  const parsed = parseConnectionString(text);
  if ("problem" in parsed) {
    return { problem: parsed.problem.replace(/postgresql:\/\/otterflo_reader:password@/, `postgresql://${RUNNER_LOGIN}@`) };
  }
  if (parsed.password !== null && parsed.password !== "") {
    return { problem: "Leave the password out: it stays on the runner's machine, in the variable the file names." };
  }
  return parsed;
}

/** The entry for the runner's sources file, from the address typed and the source's name. */
export function runnerSettings(address: ParsedConnection, name: string): SourceSettings {
  return {
    host: address.host,
    port: address.port,
    database: address.database,
    user: address.user,
    passwordEnv: passwordEnvFor(name || address.database),
    sslMode: address.sslMode,
  };
}

export interface RunnerCheckContext extends Pick<CheckContext, "schemas" | "enforcement" | "running"> {
  runnerName: string;
  /** The source's id, once it is saved. */
  sourceId: string | null;
  /** The login in the runner's sources file, as typed here. */
  user: string;
  /** The test itself was refused: the runner is offline or was removed (`503`). */
  refused?: string | null;
}

/**
 * The checks for a source a runner serves (W104): "Runner has the settings", "Reachable" and
 * "Read-only role", then the rest of the usual checks when there is more to say.
 */
export function runnerCheckRows(check: SourceCheck | null, context: RunnerCheckContext): CheckRow[] {
  const { runnerName, sourceId } = context;
  const id = sourceId ?? "its id";
  const waiting = (rowId: CheckRow["id"], label: string, detail: string): CheckRow => ({ id: rowId, label, state: context.running ? "running" : "waiting", detail: context.running ? "Checking" : detail });
  const later = (rowId: CheckRow["id"], label: string): CheckRow => ({ id: rowId, label, state: "waiting", detail: "Checked once the runner has the settings" });

  if (context.refused) {
    return [
      { id: "settings", label: "Runner has the settings", state: "failed", detail: context.refused },
      later("reachable", "Reachable"),
      later("read-only", "Read-only role"),
    ];
  }
  if (!check || check.status === "untested") {
    return [
      waiting("settings", "Runner has the settings", `${runnerName} looks for ${id} in its sources file`),
      waiting("reachable", "Reachable", "Not checked yet"),
      waiting("read-only", "Read-only role", `${context.user} must only read`),
    ];
  }
  if (check.status === "unreachable" && isMissingSettings(check.message)) {
    return [
      { id: "settings", label: "Runner has the settings", state: "failed", detail: `${runnerName} has no entry for ${id} in its sources file. Add the snippet, then check again.` },
      later("reachable", "Reachable"),
      later("read-only", "Read-only role"),
    ];
  }
  const found: CheckRow = { id: "settings", label: "Runner has the settings", state: "ok", detail: `${runnerName} found ${id} in its sources file` };
  const rest = checkRows(check, { user: context.user, schemas: context.schemas, enforcement: context.enforcement, running: false }).map((row) => {
    if (row.id === "reachable" && row.state === "ok") return { ...row, detail: `${row.detail} · from ${runnerName}` };
    if (row.id === "read-only") return { ...row, label: "Read-only role", detail: row.state === "ok" ? `${context.user} can only read` : row.detail };
    return row;
  });
  // The board's three rows; the tables row stays only when it has something to say.
  return [found, ...rest.filter((row) => row.id !== "tables" || row.state !== "ok")];
}

/** How a source's runner stands, as the source and the runners list tell it. */
export type SourceRunnerState = "none" | "ok" | "offline" | "removed";

const REMOVED = /^The runner .+ was removed\b/;

/**
 * Whether a source's runner is there: none (Otterflo keeps the connection), fine, offline, or
 * removed. A removed runner's sources keep naming it, `unreachable`, with the API's message
 * ("The runner Alex's Mac was removed. Give this source another runner or a connection."). Owners
 * and admins also have the runners list: a runner missing from it is gone.
 */
export function sourceRunnerState(
  source: Pick<Source, "runner" | "status" | "statusMessage">,
  runners?: { loaded: boolean; ids: readonly string[] } | null,
): SourceRunnerState {
  if (!source.runner) return "none";
  if (REMOVED.test(source.statusMessage ?? "")) return "removed";
  if (runners?.loaded && !runners.ids.includes(source.runner.id)) return "removed";
  return source.runner.status === "offline" ? "offline" : "ok";
}

/** "Its runner, Alex's Mac, was removed" / "is offline". Null when there is nothing wrong. */
export function runnerProblem(source: Pick<Source, "runner">, state: SourceRunnerState): string | null {
  const name = source.runner?.name || "its runner";
  if (state === "removed") return `Its runner, ${name}, was removed`;
  if (state === "offline") return `Its runner, ${name}, is offline`;
  return null;
}
