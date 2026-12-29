import { expandId } from "@/lib/links";

/*
 * What Code's addresses say (contracts/web-addresses.md): a change's number, or the task or the chat
 * whose work it is, and which of its pages comes after it. Plain functions, so the routes and what
 * opens them share one answer.
 */

/** A pull request's number as an address writes it (`318`), or null. */
export function pullNumber(text: string | null | undefined): number | null {
  return text && /^[1-9][0-9]{0,9}$/.test(text) ? Number(text) : null;
}

/** What a change came from: a task by its ID, or a chat. One of the two is there. */
export type FromAddress = { taskId: string; chatId: null } | { chatId: string; taskId: null };

/** The task (`ENG-12`) or the chat (its id) whose branch an address names, or null. */
export function changeFrom(text: string | null | undefined): FromAddress | null {
  if (!text) return null;
  if (/^[A-Za-z][A-Za-z0-9]*-[0-9]{1,10}$/.test(text)) return { taskId: text, chatId: null };
  const chatId = expandId(text);
  return chatId ? { chatId, taskId: null } : null;
}

/** A change's pages: its own (`conversation`), then every line of it at once, by turn or by commit, and its checks. */
export type ChangeTab = "conversation" | "files" | "turns" | "checks" | "commits";

/** The address segments after `/pulls/{number}` and `/changes/{conversation}`. */
export const CHANGE_SEGMENTS = ["files", "turns", "checks", "commits"] as const;

/** The page an address segment names: the change's own without one; null for a segment there is no page for. */
export function changeTab(segment: string | null | undefined): ChangeTab | null {
  if (!segment) return "conversation";
  return (CHANGE_SEGMENTS as readonly string[]).includes(segment) ? (segment as ChangeTab) : null;
}

/** One turn of an agent's work: what came of one message. */
export interface TurnPick {
  runId: string;
  turn: number;
}

/** A turn as an address has it, `?turn=9f2c…:3`. */
export const turnParam = ({ runId, turn }: TurnPick): string => `${runId}:${turn}`;

export function parseTurn(text: string | null | undefined): TurnPick | null {
  const match = /^([\w-]{1,64}):(\d{1,6})$/.exec(text ?? "");
  return match ? { runId: match[1]!, turn: Number(match[2]) } : null;
}
