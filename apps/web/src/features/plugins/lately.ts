/* Who did it and where, in the words of a plugin's Lately, and the heights of its week. Plain functions, tested on their own. */
import type { LatelyItem, LatelyWhere } from "./types";

/** Where an item happened: "task HRTH-3", "Spring launch notes", "Routine · Tag gift-guide orders". */
export function wherePart(where: LatelyWhere | null): string | null {
  if (!where) return null;
  if (where.kind === "routine") return `Routine · ${where.name}`;
  if (where.kind === "task") return where.title ? `${where.taskId} ${where.title}` : `task ${where.taskId}`;
  return where.title ? where.title : "a chat";
}

/** Who did it, for whom: "Claude Code for Sam Taylor", "Claude Code for you", or the person alone. */
export function whoPart(item: Pick<LatelyItem, "agent" | "person">, viewerId: string): string | null {
  const person = item.person ? (item.person.userId === viewerId ? "you" : item.person.name) : null;
  if (item.agent && person) return `${item.agent.name} for ${person}`;
  return item.agent?.name ?? (person === "you" ? "You" : person);
}

/** Each day's bar, as a share of the busiest day (at least a sliver for a day with any). */
export function barHeights(days: readonly number[]): number[] {
  const most = Math.max(0, ...days);
  return days.map((count) => (count === 0 || most === 0 ? 0 : Math.max(0.18, count / most)));
}
