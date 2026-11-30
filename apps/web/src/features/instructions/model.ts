/*
 * The instructions screens' words and rules, as plain functions (contracts/agents-anywhere.md,
 * "Instructions"): limits, who made a version, a request's diff and title, its outcome, and
 * which Inbox items still need the person.
 */
import type { InstructionAuthor, InstructionsRequest, InstructionVersion, RequestScope, StoredScope } from "./types";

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

/** What a version did: "Restored version 2", its reason, "Approved by Alex Morgan". */
export function versionDetail(version: InstructionVersion): string {
  if (version.restoredFrom !== null) return `restored version ${version.restoredFrom}`;
  const parts: string[] = [];
  if (version.reason) parts.push(version.reason.replace(/\.$/, ""));
  if (version.approvedBy) parts.push(`approved by ${version.approvedBy.name}`);
  if (parts.length) return parts.join(" · ");
  return version.version === 1 ? "wrote them" : "changed them";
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

/** "+3 −1". */
export function diffCounts(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const row of diffRows(diff)) {
    if (row.kind === "added") added += 1;
    else if (row.kind === "removed") removed += 1;
  }
  return { added, removed };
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

/** An item that waits for the person: a request they can answer, or an outcome of theirs not marked done. */
export function needsYou(item: InstructionsRequest): boolean {
  return item.kind === "instructions_request" ? item.status === "pending" : item.doneAt === null;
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
  return { needsYou: waiting, handled: handled.filter((item) => !needsYou(item)).map(row).filter((one) => !keys.has(one.key)) };
}

/** The handled row's word: "Approved", "Declined", "Expired", or for an outcome, "Marked done". */
export function handledLabel(item: InstructionsRequest): string {
  if (item.kind === "instructions_outcome") return "Marked done";
  return item.status === "approved" ? "Approved" : item.status === "denied" ? "Declined" : "Expired";
}
