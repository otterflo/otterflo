import { runDrc, runLayoutErc } from "./checks/drc.js";
import { CircuitError, createCircuit } from "./circuit.js";
import { compileBoard } from "./compile.js";
import { connectivity } from "./connectivity.js";
import { LayoutError, layoutErrorToBuildError, parseLayout } from "./layout.js";
import { compileModule, errorPosition, SourceError, toBuildError } from "./source.js";
import type { Board, Check, Layout, Netlist, PcbResult, PcbStats } from "./types.js";

/*
 * One build: circuit.js → netlist, layout.json → board, then the checks and the stats. Pure, no
 * I/O: the sandbox's runtime and the CLI both call it.
 */

export type PcbFiles = Record<string, string | undefined>;

export interface Built {
  netlist: Netlist;
  layout: Layout;
  board: Board;
  checks: Check[];
  stats: PcbStats;
  logs: string[];
}

const MAX_LOGS = 500;

function format(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.message;
  try {
    return JSON.stringify(value, (_k, v) => (v && typeof v === "object" && (v as { kind?: string }).kind === "pin" ? String(v) : v));
  } catch {
    return String(value);
  }
}

function consoleFor(logs: string[], sink?: (...args: unknown[]) => void) {
  const push = (...args: unknown[]) => {
    if (logs.length < MAX_LOGS) logs.push(args.map(format).join(" "));
    else if (logs.length === MAX_LOGS) logs.push("… more logs left out");
    sink?.(...args);
  };
  return { log: push, info: push, warn: push, error: push, debug: push };
}

/** params.json, if the design has one: `{ "name": value }` or `{ "name": { "value": … } }`. */
export function readParams(text: string | undefined): Record<string, unknown> {
  if (!text?.trim()) return {};
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k, v && typeof v === "object" && !Array.isArray(v) && "value" in v ? (v as { value: unknown }).value : v]),
    );
  } catch {
    return {};
  }
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

export function statsOf(netlist: Netlist, board: Board): PcbStats {
  const conn = connectivity(board);
  return {
    parts: netlist.parts.length,
    nets: netlist.nets.length,
    placed: board.parts.filter((p) => p.placed).length,
    unrouted: conn.unrouted,
    connections: conn.connections,
    routedPercent: conn.connections ? Math.round(((conn.connections - conn.unrouted) / conn.connections) * 1000) / 10 : 100,
  };
}

/** Runs circuit.js and returns its netlist and the circuit's own checks. Throws SourceError. */
export function runCircuit(source: string | undefined, params: Record<string, unknown>, logs: string[], log?: (...args: unknown[]) => void): { netlist: Netlist; checks: Check[] } {
  if (source === undefined) throw new SourceError("circuit.js is missing");
  const shim = consoleFor(logs, log);
  const fn = compileModule(source, "circuit.js", shim);
  if (typeof fn !== "function") throw new SourceError("circuit.js's default export must be a function: export default function circuit({ pcb, params }) { … }");
  const { pcb, finish } = createCircuit();
  let returned: unknown;
  try {
    returned = (fn as (args: unknown) => unknown)({ pcb, params: Object.freeze({ ...params }) });
  } catch (e) {
    const pos = errorPosition(e);
    const message = e instanceof CircuitError || e instanceof Error ? e.message : String(e);
    throw new SourceError(`${message}${pos.line ? ` (line ${pos.line})` : ""}`, pos.line, pos.column);
  }
  if (returned && typeof (returned as Promise<unknown>).then === "function") {
    throw new SourceError("circuit() must not be async: build the parts and nets directly, then return");
  }
  return finish();
}

/** Builds everything, throwing a SourceError or LayoutError on a build error. */
export function build(files: PcbFiles, log?: (...args: unknown[]) => void, logs: string[] = []): Built {
  const params = readParams(files["params.json"]);
  const { netlist, checks: circuitChecks } = runCircuit(files["circuit.js"], params, logs, log);
  const layout = parseLayout(files["layout.json"]);
  const board = compileBoard(netlist, layout);
  const checks = [...circuitChecks, ...runLayoutErc(board, netlist, layout), ...runDrc(board, netlist)].sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity],
  );
  return { netlist, layout, board, checks, stats: statsOf(netlist, board), logs };
}

/** The runtime's evaluate: a PcbResult, never a throw. */
export function evaluate(files: PcbFiles, log?: (...args: unknown[]) => void): PcbResult {
  const logs: string[] = [];
  try {
    const b = build(files, log, logs);
    return { ok: true, netlist: b.netlist, board: b.board, checks: b.checks, stats: b.stats, logs };
  } catch (e) {
    if (e instanceof LayoutError) return { ok: false, error: layoutErrorToBuildError(e), logs };
    return { ok: false, error: toBuildError(e, "circuit.js"), logs };
  }
}
