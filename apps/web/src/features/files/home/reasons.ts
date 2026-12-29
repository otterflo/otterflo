import type { CardReason } from "./group";

/*
 * Why a file is in Home's Jump back in, in words, and how long ago something was, in a sentence. Plain
 * functions, so every case is tested. A list or a page says a time instead (lib/time.ts).
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const isYesterday = (then: Date, now: Date) => {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return sameDay(then, yesterday);
};

/** "just now", "5 min ago", "2h ago", "yesterday", "on Monday", "on Nov 3": how long ago, in a sentence. */
export function agoText(iso: string, now: Date): string {
  const then = new Date(iso);
  const elapsed = now.getTime() - then.getTime();
  if (Number.isNaN(elapsed)) return "";
  if (elapsed < MINUTE) return "just now";
  if (elapsed < 60 * MINUTE) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (sameDay(then, now) || elapsed < 6 * 60 * MINUTE) return `${Math.floor(elapsed / (60 * MINUTE))}h ago`;
  if (isYesterday(then, now)) return "yesterday";
  if (elapsed < 6 * DAY) return `on ${then.toLocaleDateString("en-US", { weekday: "long" })}`;
  return `on ${then.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

/** A card's reason, in words. */
export function reasonText(
  card: { reason: CardReason; at: string; by: { name: string; agent?: { name: string } | null } | null },
  context: { since: string | null; now: Date },
): string {
  const who = card.by?.agent?.name ?? card.by?.name ?? "Someone";
  switch (card.reason) {
    case "edited":
      return `You edited ${agoText(card.at, context.now)}`;
    case "commented":
      return `${who} commented`;
    case "agent_changed":
      return context.since && Date.parse(card.at) > Date.parse(context.since) ? `${who} changed it while you were away` : `${who} changed it`;
    case "shared":
      return "Shared with you";
    case "recent":
      return `${who} edited ${agoText(card.at, context.now)}`;
  }
}
