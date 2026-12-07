/*
 * Fix with agent (contracts/agent-runs.md, "Fix with agent"): what the button shows. Wherever a
 * file reads as broken, one button asks the built-in agent to repair it; the result waits for Keep
 * or Rewind like any agent edit. Plain TypeScript, so the states can be tested on their own.
 */
import { isApiError } from "@/lib/http/errors";
import type { ToolRules } from "@/features/settings/api";

/** The rule key that turns the button off. */
export const FIX_RULE = "fix_file";

/** The one sentence shown when a run ended and didn't say why it couldn't fix the file. */
export const NO_SENTENCE = "Otterflo couldn't fix it.";

/**
 * - `idle`: the button.
 * - `fixing`: "Otterflo is fixing it…" with a spinner, while the run starts and goes.
 * - `fixed`: the run changed the file; its agent edit shows for Keep or Rewind, so the button goes.
 * - `unfixed`: the run ended without a change; its sentence shows where the button was.
 */
export type FixState =
  | { phase: "idle" }
  | { phase: "fixing"; runId: string | null }
  | { phase: "fixed"; runId: string }
  | { phase: "unfixed"; runId: string; sentence: string };

/**
 * Whether the person may press the button: Allowed unless the workspace turns `fix_file` Off (its own
 * rule, or `*`), or their own rule does. Ask reads as Allowed: pressing the button is the ask.
 * Unknown while the rules load, so the button doesn't flash in and out.
 */
export function fixAllowed(rules: Pick<ToolRules, "workspace" | "personal"> | undefined): boolean | undefined {
  if (!rules) return undefined;
  const workspace = rules.workspace.find((rule) => rule.tool === FIX_RULE)?.rule ?? rules.workspace.find((rule) => rule.tool === "*")?.rule;
  if (workspace === "off") return false;
  return rules.personal.find((rule) => rule.tool === FIX_RULE)?.rule !== "off";
}

/** What a run's events say about the fix: still going, or how it ended. */
export function outcomeOf(
  runId: string,
  view: { ended: boolean; changedFiles: readonly string[]; summary: string | null; error: string | null },
): FixState {
  if (!view.ended) return { phase: "fixing", runId };
  if (view.changedFiles.length > 0) return { phase: "fixed", runId };
  const sentence = (view.summary ?? view.error ?? "").trim();
  return { phase: "unfixed", runId, sentence: sentence || NO_SENTENCE };
}

/** The run already fixing the file, from a 409 (`error.runId`), so the button follows it instead. */
export function busyRunOf(error: unknown): string | null {
  if (!isApiError(error, "conflict")) return null;
  const runId = (error.body as { error?: { runId?: unknown } } | undefined)?.error?.runId;
  return typeof runId === "string" ? runId : null;
}

/**
 * Fix runs this page started, by file, so a view shown again follows the same run. A run that
 * couldn't fix the file keeps its sentence while the file shows the same problem; a new problem
 * brings the button back.
 */
const runs = new Map<string, { state: FixState; problem: string }>();

export const fixKey = (workspaceId: string, path: string) => `${workspaceId}\n${path}`;

export function rememberedFix(key: string, problem: string | null | undefined): FixState {
  const kept = runs.get(key);
  if (!kept) return { phase: "idle" };
  if (kept.state.phase === "unfixed" && kept.problem !== (problem ?? "")) return { phase: "idle" };
  return kept.state;
}

export function rememberFix(key: string, problem: string | null | undefined, state: FixState): void {
  if (state.phase === "idle" || state.phase === "fixed") runs.delete(key);
  else runs.set(key, { state, problem: problem ?? "" });
}
