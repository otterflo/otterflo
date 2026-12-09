import { isOtterfloActor } from "./group";
import { firstName } from "@/lib/storage/authors";
import { workingText } from "@/features/chats/working-words";
import type { HomeRunState } from "./api";
import type { CardReason, HomeActor, HomeRow } from "./group";

/*
 * Files Home's words (contracts/product-api.md, "Files Home", "In the web app"): why a card is in
 * Jump back in, what a row says happened, where a run stands, and the times beside them. Plain
 * functions, so every case is tested.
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

/** "now", "12 min", "3 h", "Yesterday", "Mon", "Nov 3": a row's time, short enough for its column. */
export function whenText(iso: string, now: Date): string {
  const then = new Date(iso);
  const elapsed = now.getTime() - then.getTime();
  if (Number.isNaN(elapsed)) return "";
  if (elapsed < MINUTE) return "now";
  if (elapsed < 60 * MINUTE) return `${Math.floor(elapsed / MINUTE)} min`;
  if (sameDay(then, now) || elapsed < 6 * 60 * MINUTE) return `${Math.floor(elapsed / (60 * MINUTE))} h`;
  if (isYesterday(then, now)) return "Yesterday";
  if (elapsed < 6 * DAY) return then.toLocaleDateString("en-US", { weekday: "short" });
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Since you were here's note: when the previous visit ended ("Yesterday, 6:40 PM"), or "Last 7 days". */
export function sinceText(since: string | null, now: Date): string {
  if (!since) return "Last 7 days";
  const then = new Date(since);
  if (Number.isNaN(then.getTime())) return "Last 7 days";
  // ICU puts a narrow no-break space before AM and PM; text reads with a plain one.
  const time = then.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  if (sameDay(then, now)) return `Today, ${time}`;
  if (isYesterday(then, now)) return `Yesterday, ${time}`;
  if (now.getTime() - then.getTime() < 6 * DAY) return `${then.toLocaleDateString("en-US", { weekday: "long" })}, ${time}`;
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(then.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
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

/** A person or an agent on a row: "Sam Taylor", "you", or the agent with whom it worked for. */
export function actorName(actor: HomeActor, me: string): string {
  if (actor.kind === "agent") return actor.agent.name;
  return actor.userId === me ? "You" : actor.name;
}

/** "for you", "for Jordan": whom an agent worked for. */
export function forWhom(actor: HomeActor, me: string): string | null {
  // Otterflo's own services (an otterflo-… actor) work for nobody in particular.
  if (actor.kind === "agent" && isOtterfloActor(actor.userId)) return null;
  if (actor.kind !== "agent") return null;
  return actor.userId === me ? "for you" : `for ${firstName(actor.name)}`;
}

/** What a row says happened after who did it: "changed 2 files", "edited", "added 6 photos". */
export function rowAction(row: Pick<HomeRow, "verb" | "files" | "run" | "others" | "comment">): string {
  const count = row.files.length;
  const files = (noun: string, plural: string) => `${count} ${count === 1 ? noun : plural}`;
  if (row.verb === "changed") {
    // Several files in one folder say where: "changed 6 files in Holiday drop".
    const parents = new Set(row.files.map((file) => file.path.slice(0, file.path.lastIndexOf("/"))));
    const folder = parents.size === 1 ? [...parents][0]!.split("/").filter(Boolean).pop() : undefined;
    const what = count === 1 ? "" : ` ${files("file", "files")}${folder && parents.size === 1 && [...parents][0]!.split("/").filter(Boolean).length > 1 ? ` in ${folder}` : ""}`;
    return row.run?.state === "working" || row.run?.state === "waiting" ? `is changing${what}` : `changed${what}`;
  }
  if (row.verb === "commented") return row.comment && row.comment.count > 1 ? `left ${row.comment.count} comments on` : "commented on";
  if (row.verb === "added" && count > 1) {
    const photos = row.files.every((file) => file.mediaType?.startsWith("image/"));
    return `added ${photos ? files("photo", "photos") : files("file", "files")}`;
  }
  return row.verb;
}

/** "and Sam Taylor", "and 2 others": the rest of a file row's people. */
export function othersText(others: readonly HomeActor[]): string | null {
  if (!others.length) return null;
  return others.length === 1 ? `and ${others[0]!.name}` : `and ${others.length} others`;
}

/** Where a run stands, for its row's last column: what to show, and in which voice. */
export type RunStateView =
  | { kind: "working"; text: string; spoken: string }
  | { kind: "waiting"; text: string; working: boolean }
  | { kind: "review" }
  | { kind: "done"; text: string };

/**
 * A run's state for the person reading: at work, in its otter word ("Paddling", which screen
 * readers hear as "Working"); waiting for its person ("Waiting for you" while it asks, "Waiting for
 * Jordan" while its changes wait for their Keep); Review on the reader's own changes; then who
 * kept, rewound or reviewed them. Null when there is nothing to say.
 *
 * `waits` says whether anything of the reader's run still waits for their Keep or Rewind, as To
 * review has it (features/runs/to-review.ts, what Review opens); null while it can't say yet. A run
 * the API still counts open, with nothing left to review (kept, rewound or changed since), reads
 * as reviewed: Review would open nothing.
 */
export function runStateView(
  run: { id: string; state: HomeRunState | null; person: { userId: string | null; name: string } } | null,
  me: string,
  waits: ((runId: string) => boolean | null) | null = null,
): RunStateView | null {
  if (!run?.state) return null;
  const mine = run.person.userId === me;
  if (run.state === "open" && mine && waits?.(run.id) === false) return { kind: "done", text: "You reviewed" };
  const whom = mine ? "you" : firstName(run.person.name) || "its person";
  switch (run.state) {
    case "working":
      return { kind: "working", ...workingText(run.id) };
    case "waiting":
      return { kind: "waiting", text: `Waiting for ${whom}`, working: true };
    case "open":
      return mine ? { kind: "review" } : { kind: "waiting", text: `Waiting for ${whom}`, working: false };
    // The reader's own say it in their voice ("You kept"), as on the board; others' say who.
    case "kept":
      return { kind: "done", text: mine ? "You kept" : `Kept by ${whom}` };
    case "rewound":
      return { kind: "done", text: mine ? "You rewound" : `Rewound by ${whom}` };
    case "reviewed":
      return { kind: "done", text: mine ? "You reviewed" : `Reviewed by ${whom}` };
  }
}

/** Where a file is, as a row shows it: its team folder, then the folder it is in. "Marketing › Spring launch". */
export function whereText(path: string, rootName: string | null): string {
  const segments = path.split("/").filter(Boolean);
  const root = rootName ?? segments[0] ?? "";
  const folder = segments.length > 2 ? segments[segments.length - 2] : null;
  return folder ? `${root} › ${folder}` : root;
}
