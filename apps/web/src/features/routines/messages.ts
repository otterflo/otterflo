import type { FiringKind } from "./types";

/*
 * A routine's own message in its chat (contracts/routines.md, "Actions"): posted from the routine
 * for its owner (`author.agent.id` is `routine`), its text is the instruction, then what fired it,
 * fenced as data. The chat shows the instruction and folds the data away. Plain functions.
 */

export const ROUTINE_AGENT_ID = "routine";

export function isRoutineMessage(author: { agent: { id: string } | null } | null | undefined): boolean {
  return author?.agent?.id === ROUTINE_AGENT_ID;
}

export interface RoutineMessageParts {
  instruction: string;
  /** What fired it, as the run got it; empty when the message has none. */
  data: string;
  /** The trigger the data names, when it can be read. */
  trigger: FiringKind | null;
}

const MARKER = "\n\n---\n\nOtterflo started this run for the routine";

export function splitRoutineMessage(content: string): RoutineMessageParts {
  const at = content.lastIndexOf(MARKER);
  if (at === -1) return { instruction: content.trim(), data: "", trigger: null };
  const data = content.slice(at + "\n\n---\n\n".length).trim();
  const match = /"trigger"\s*:\s*"(schedule|event|webhook|manual)"/.exec(data);
  return { instruction: content.slice(0, at).trim(), data, trigger: (match?.[1] as FiringKind | undefined) ?? null };
}
