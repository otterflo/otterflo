import type { Board, Check, PcbStats, Point } from "@otterflo/pcb";

/*
 * The Design checks strip: counts by severity, the first issue, and one line of facts about the
 * board ("1 more warning · 48 components · 126 nets · All connections routed").
 */

export interface ChecksSummary {
  errors: number;
  warnings: number;
  notes: number;
  first: Check | null;
  /** "1 more warning", "3 more issues", or null when there's none after the first. */
  more: string | null;
  /** The board's facts, in order. */
  facts: string[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function summarizeChecks(checks: Check[], stats: PcbStats): ChecksSummary {
  const errors = checks.filter((c) => c.severity === "error").length;
  const warnings = checks.filter((c) => c.severity === "warning").length;
  const notes = checks.length - errors - warnings;
  const first = checks[0] ?? null;
  const rest = checks.slice(1);
  let more: string | null = null;
  if (rest.length) {
    const kinds = new Set(rest.map((c) => c.severity));
    const noun = kinds.size > 1 ? "issue" : rest[0]!.severity === "error" ? "error" : rest[0]!.severity === "warning" ? "warning" : "note";
    more = `${rest.length} more ${rest.length === 1 ? noun : `${noun}s`}`;
  }
  const facts = [plural(stats.parts, "component"), plural(stats.nets, "net")];
  if (stats.placed < stats.parts) facts.push(`${stats.parts - stats.placed} unplaced`);
  if (!stats.connections || stats.unrouted === 0) facts.push("All connections routed");
  else facts.push(`${stats.unrouted} of ${plural(stats.connections, "connection")} to route`);
  return { errors, warnings, notes, first, more, facts };
}

/** "0 errors", "2 warnings". */
export const countLabel = (n: number, noun: "error" | "warning" | "note") => plural(n, noun);

export interface CheckSpot {
  /** Board millimeters. */
  point: Point | null;
  ref?: string;
  net?: string;
}

/** Where on the board a check points: its spot, else its part's center. */
export function checkSpot(check: Check, board: Board | null): CheckSpot | null {
  const at = check.at;
  if (!at) return null;
  if ("x" in at && typeof at.x === "number") return { point: [at.x, at.y], ref: at.ref, net: at.net };
  const ref = "part" in at ? at.part : undefined;
  if (!ref) return null;
  const part = board?.parts.find((p) => p.ref === ref);
  return { point: part ? [part.x, part.y] : null, ref };
}
