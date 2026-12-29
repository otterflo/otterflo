import type { FiringKind, PluginEvent, PluginItem } from "./types";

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
  const match = /"trigger"\s*:\s*"(schedule|event|webhook|manual|github|plugin)"/.exec(data);
  return { instruction: content.slice(0, at).trim(), data, trigger: (match?.[1] as FiringKind | undefined) ?? null };
}

/** One plugin event as the run got it (contracts/routines.md, "What the agent is told"). */
export interface StartedByEvent {
  event: PluginEvent;
  account: string;
  provider: string;
  at: string | null;
  matched: string[];
  item: PluginItem | null;
}

/** A plugin firing's events, from a routine message's fenced data (W155's "Started by"); null for other triggers. */
export function pluginEventsOf(data: string): { events: StartedByEvent[]; total: number } | null {
  const block = /----- BEGIN DATA ([0-9a-f]+) -----\n([\s\S]*?)\n----- END DATA \1 -----/.exec(data);
  if (!block) return null;
  try {
    const parsed = JSON.parse(block[2]!) as { trigger?: unknown; events?: unknown; total?: unknown };
    if (parsed.trigger !== "plugin" || !Array.isArray(parsed.events)) return null;
    const events = parsed.events.flatMap((raw): StartedByEvent[] => {
      const one = (raw ?? {}) as Record<string, unknown>;
      if (typeof one.event !== "string" || typeof one.account !== "string" || typeof one.provider !== "string") return [];
      const item = one.item && typeof one.item === "object" ? (one.item as PluginItem) : null;
      return [
        {
          event: one.event as PluginEvent,
          account: one.account,
          provider: one.provider,
          at: typeof one.at === "string" ? one.at : null,
          matched: Array.isArray(one.matched) ? one.matched.filter((value): value is string => typeof value === "string") : [],
          item,
        },
      ];
    });
    return events.length ? { events, total: typeof parsed.total === "number" ? parsed.total : events.length } : null;
  } catch {
    return null;
  }
}
