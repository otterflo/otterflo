/*
 * The instructions screens' words and rules, as plain functions (contracts/agents-anywhere.md,
 * "Instructions"): limits, who changed them, a request's diff and title, its outcome, and
 * which Inbox items still need the person.
 */
import { at } from "@/lib/links";
import { whoDid, type InboxCrumb, type InboxLine, type InboxLineContext } from "@/features/inbox/rows";
import type { InstructionAuthor, InstructionsRequest, RequestScope, StoredScope } from "./types";

/** At most this many characters (the API refuses more). A team's file may be longer in Files; agents read 4,000 of it. */
export const LIMITS: Record<StoredScope | "team", number> = { workspace: 8_000, personal: 4_000, team: 16_000 };

/** What the editor for one's own instructions says (contracts/agents-anywhere.md, "Personal instructions in shared places"). */
export const PERSONAL_WARNING =
  "Your agents read these in your own runs too. What a run says in a shared chat or a team's task, others there can read.";

/** A reason the approvers read: one sentence. */
export const MAX_REASON = 300;

export const teamFilePath = (team: string) => `/${team}/AGENTS.md`;

/** "1,204 of 8,000", and whether it is over. */
export function limitText(scope: StoredScope | "team", text: string): { text: string; over: boolean } {
  const limit = LIMITS[scope];
  return { text: `${text.length.toLocaleString("en-US")} of ${limit.toLocaleString("en-US")}`, over: text.length > limit };
}

/** A relative time inside a sentence: "just now", "4 min ago", "Yesterday", "Nov 3". */
export function within(ago: string): string {
  return ago === "Now" ? "just now" : ago;
}

/** The first lines of a file, for a preview: at most `lines`, with "…" when there is more. */
export function firstLines(text: string, lines = 4): string {
  const all = text.trim().split("\n");
  return all.length > lines ? `${all.slice(0, lines).join("\n")}\n…` : all.join("\n");
}

/** "Sam Taylor", "Claude Code for Sam Taylor", "Claude Code for Sam Taylor on Sam's Mac". */
export function authorLine(author: Pick<InstructionAuthor, "name" | "agent" | "device">): string {
  const who = author.agent ? `${author.agent.name} for ${author.name}` : author.name;
  return author.device ? `${who} on ${author.device}` : who;
}

export type DiffRow = { kind: "added" | "removed" | "kept"; text: string } | { kind: "skipped" };

/** A request's diff as rows. */
export function diffRows(diff: string): DiffRow[] {
  if (!diff) return [];
  return diff.split("\n").map((line): DiffRow => {
    if (line === "…") return { kind: "skipped" };
    if (line.startsWith("+ ")) return { kind: "added", text: line.slice(2) };
    if (line.startsWith("- ")) return { kind: "removed", text: line.slice(2) };
    return { kind: "kept", text: line.startsWith("  ") ? line.slice(2) : line };
  });
}

/** Which instructions: "the workspace's instructions", "Marketing's instructions". */
export function layerTitle(scope: RequestScope, team: { name: string } | null): string {
  return scope === "team" ? `${team?.name ?? "A team"}'s instructions` : "The workspace's instructions";
}

/** A request's title in the Inbox. */
export function requestTitle(item: Pick<InstructionsRequest, "scope" | "team">): string {
  return item.scope === "team" ? `Change ${item.team?.name ?? "a team"}'s instructions` : "Change the workspace's instructions";
}

/** Who asked: "Claude Code for Sam Taylor on Sam's Mac", or the person alone. */
export function askerLine(item: Pick<InstructionsRequest, "asker">): string {
  return authorLine({ name: item.asker.person.name, agent: item.asker.agent, device: item.asker.device });
}

/** An answered or expired request, for the asker and in Handled. */
export function outcomeLine(item: Pick<InstructionsRequest, "status" | "decidedBy" | "version">): string {
  const who = item.decidedBy?.name ?? "An admin";
  switch (item.status) {
    case "approved":
      return item.version ? `${who} approved it: now version ${item.version}` : `${who} approved it`;
    case "denied":
      return `${who} declined it`;
    case "expired":
      return "Nobody answered it in 7 days, so it expired";
    default:
      return "Waiting for an owner or admin";
  }
}

/** "Expires in 6 days", "Expires today". */
export function expiresText(expiresAt: string, now: Date = new Date()): string {
  const days = Math.floor((Date.parse(expiresAt) - now.getTime()) / 86_400_000);
  if (Number.isNaN(days) || days < 0) return "Expired";
  if (days === 0) return "Expires today";
  return days === 1 ? "Expires tomorrow" : `Expires in ${days} days`;
}

/**
 * An item that waits for the person: a request they can answer, or how one of theirs ended, until
 * they mark it done. Their own that nobody answered yet waits for an admin, not for them.
 */
export function needsYou(item: InstructionsRequest): boolean {
  return item.kind === "instructions_request" ? item.status === "pending" : item.status !== "pending" && item.doneAt === null;
}

/** The Inbox's rows of this kind. */
export interface InstructionsRow {
  key: string;
  at: string;
  item: InstructionsRequest;
}

/** The open and handled lists as Inbox rows: waiting ones by when they were asked, handled by when they were. */
export function instructionsRows(open: readonly InstructionsRequest[], handled: readonly InstructionsRequest[]): { needsYou: InstructionsRow[]; handled: InstructionsRow[] } {
  const row = (item: InstructionsRequest): InstructionsRow => ({
    key: `instructions:${item.kind}:${item.id}`,
    at: needsYou(item) ? item.createdAt : (item.handledAt ?? item.createdAt),
    item,
  });
  const waiting = open.filter(needsYou).map(row);
  const keys = new Set(waiting.map((one) => one.key));
  const ended = handled.filter((item) => !needsYou(item) && item.status !== "pending").map(row);
  return { needsYou: waiting, handled: ended.filter((one) => !keys.has(one.key)) };
}

/** "Agent instructions › Marketing". */
export const instructionsCrumbs = ({ item: { scope, team } }: InstructionsRow): InboxCrumb[] => [
  { label: "Agent instructions", icon: "docs", leads: { target: at.settings("agents") } },
  { label: scope === "team" ? (team?.name ?? "A team") : "Workspace" },
];

/** An item as a line in the Inbox's side panel: what would change, or how the person's own request ended. */
export function instructionsLine({ item }: InstructionsRow, { handled, viewerId }: InboxLineContext): InboxLine {
  const teamId = item.team?.id ?? null;
  if (item.kind === "instructions_outcome") {
    const who = item.decidedBy?.name ?? "An admin";
    return {
      face: item.decidedBy ? { person: item.decidedBy } : { icon: "docs" },
      title: item.status === "approved" ? `${who} approved your change` : item.status === "denied" ? `${who} declined your change` : "Nobody answered your change",
      from: item.scope === "team" ? `${item.team?.name ?? "A team"}'s instructions` : "The workspace's instructions",
      note: handled ? "Done" : item.message,
      teamId,
    };
  }
  const who = whoDid(item.decidedBy, viewerId);
  const ended = item.status === "approved" ? `${who ?? "Someone"} approved it` : item.status === "denied" ? `${who ?? "Someone"} declined it` : "Nobody answered in time";
  return {
    face: item.asker.agent ? { agent: { id: item.asker.agent.id } } : { person: item.asker.person },
    title: requestTitle(item),
    from: askerLine(item),
    note: handled ? ended : null,
    teamId,
  };
}
