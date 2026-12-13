/*
 * Memory's words and rules as plain functions (contracts/memory.md, "UI contract"): where a
 * memory lives, since when, where it came from, the chat line's words, whether an edit changed a
 * fact or only corrected it, and which MEMORY.md files are memory at all.
 */
import type { Memory, MemoryNote, MemoryPart, MemoryScope, MemorySource, MemoryTarget, RecentMemory } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `2026-12-08` → "Dec 8" (with the year when it isn't `now`'s). */
export function shortDate(day: string | null | undefined, now: Date = new Date()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(day ?? "");
  if (!match) return "";
  const [, year, month, date] = match;
  const label = `${MONTHS[Number(month) - 1]} ${Number(date)}`;
  return Number(year) === now.getUTCFullYear() ? label : `${label}, ${year}`;
}

/** "since Dec 8", "since today". */
export function sinceLabel(since: string, now: Date = new Date()): string {
  return since === now.toISOString().slice(0, 10) ? "since today" : `since ${shortDate(since, now)}`;
}

/** A Past fact's dates: "Nov 2 to Dec 8". */
export function pastRange(memory: Pick<Memory, "since" | "until">, now: Date = new Date()): string {
  const from = shortDate(memory.since, now);
  const to = memory.until ? shortDate(memory.until, now) : "";
  return to ? `${from} to ${to}` : from;
}

/** Which part of the Guide a memory belongs to, in a person's words. */
export function placeLabel(where: { scope: MemoryScope; team: { name: string } | null; project: { name: string } | null }, workspaceName = "the workspace"): string {
  switch (where.scope) {
    case "personal":
      return "Just for you";
    case "workspace":
      return workspaceName;
    case "project":
      return where.project?.name ?? "A project";
    default:
      return where.team?.name ?? "A team folder";
  }
}

export type SourceIcon = "chat" | "task" | "file" | "run" | "person" | "hidden";

/**
 * A source chip's words and icon ("Sources"): the chat's title, the task's ID, the file's name,
 * "Added by Sam Taylor". A source the reader can't open says only what kind it was.
 */
export function sourceChip(source: MemorySource | null, memory?: Pick<Memory, "hidden" | "addedBy">): { label: string; icon: SourceIcon } | null {
  if (memory?.hidden) return { label: "Hidden step", icon: "hidden" };
  if (!source) return memory?.addedBy && !memory.addedBy.agent ? { label: `Added by ${memory.addedBy.name}`, icon: "person" } : null;
  const closed: Record<MemorySource["type"], string> = {
    chat: "From a chat",
    run: "From an agent's run",
    task: "From a task",
    comment: "From a comment",
    file: "From a file",
    person: "Added by someone",
  };
  const icon: SourceIcon = source.type === "comment" ? "task" : source.type;
  if (!source.open || !source.title) return { label: closed[source.type], icon };
  if (source.type === "person") return { label: /^Added by /.test(source.title) ? source.title : `Added by ${source.title}`, icon };
  return { label: source.title, icon };
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** "Confirmed by Alex", or "Saved by Otterflo" while nobody has. */
export function confirmedLine(memory: Pick<Memory, "confirmedBy" | "addedBy">): string {
  const first = memory.confirmedBy[0];
  if (first) return memory.confirmedBy.length > 1 ? `Confirmed by ${firstName(first.name)} and ${memory.confirmedBy.length - 1} more` : `Confirmed by ${firstName(first.name)}`;
  return memory.addedBy?.agent ? "Saved by Otterflo" : memory.addedBy ? `Added by ${firstName(memory.addedBy.name)}` : "Saved by Otterflo";
}

/** The person to show a row's avatar for: who confirmed it, else who added it (none for Otterflo's own). */
export function rowPerson(memory: Pick<Memory, "confirmedBy" | "addedBy">): { userId: string | null; name: string } | null {
  if (memory.confirmedBy[0]) return memory.confirmedBy[0];
  if (memory.addedBy && !memory.addedBy.agent) return memory.addedBy;
  return null;
}

const NUMBERS = /\d+(?:[.,:]\d+)*/g;
const MONTH_WORDS = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b/gi;

/**
 * Whether an edit changed the fact rather than corrected its words ("Edit"): the dates or numbers
 * in it differ. "It changed (keep the old one in Past)" starts checked then.
 */
export function looksChanged(before: string, after: string): boolean {
  const facts = (text: string) => [...(text.match(NUMBERS) ?? []), ...(text.match(MONTH_WORDS) ?? []).map((word) => word.toLowerCase().slice(0, 3))].join("|");
  return before.trim() !== after.trim() && facts(before) !== facts(after);
}

/** The part a short date or number from the old words left: "Launch day is December 15, 2026." → "December 15". */
export function changedBit(before: string, after: string): string | null {
  const date = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}\b/i;
  const old = date.exec(before)?.[0];
  if (old && !after.includes(old)) return old;
  const numbers = before.match(NUMBERS) ?? [];
  const changed = numbers.find((value) => !after.includes(value));
  return changed ?? null;
}

/**
 * The chat line's words ("The chat line"): "Remembered: …", "Remembered for Fernway: … (was
 * December 15)", "Remembered for you: …", "Suggested for Hearth & Co.: …".
 */
export function noteLead(note: Pick<MemoryNote, "action" | "scope" | "team" | "project">): { lead: string; place: string | null } {
  const place = note.scope === "project" ? (note.project?.name ?? null) : note.scope === "team" ? (note.team?.name ?? null) : note.scope === "workspace" ? "everyone" : null;
  if (note.action === "suggested") return { lead: "Suggested for", place };
  if (note.action === "kept_personal") return { lead: "Remembered for you", place: null };
  if (note.scope === "personal") return { lead: "Remembered", place: null };
  return { lead: "Remembered for", place };
}

/** "(was December 15)" for a save that replaced a fact. */
export function wasLine(text: string, replacedText: string | null | undefined): string | null {
  if (!replacedText) return null;
  const bit = changedBit(replacedText, text);
  return bit ? `was ${bit}` : `was “${trimFact(replacedText)}”`;
}

/** A fact without its final period, for quoting. */
export function trimFact(text: string): string {
  return text.trim().replace(/\.$/, "");
}

/** Recently remembered's rows, newest first, at most `limit` with the rest counted. */
export function recentRows(items: readonly RecentMemory[], limit = 5): { shown: RecentMemory[]; more: number } {
  const sorted = [...items].sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
  return { shown: sorted.slice(0, limit), more: Math.max(0, sorted.length - limit) };
}

/** The Guide's part for a memory file. */
export type GuidePlace = { scope: "workspace" } | { scope: "personal" } | { scope: "team"; teamId: string };

/** The memory files of one Guide part: the workspace's, a teamspace's (its projects after), or the person's own. */
export function partsFor(parts: readonly MemoryPart[] | undefined, where: GuidePlace): { own: MemoryPart | null; projects: MemoryPart[] } {
  const list = parts ?? [];
  if (where.scope !== "team") return { own: list.find((part) => part.scope === where.scope) ?? null, projects: [] };
  return {
    own: list.find((part) => part.scope === "team" && part.team?.id === where.teamId) ?? null,
    projects: list.filter((part) => part.scope === "project" && part.team?.id === where.teamId),
  };
}

/** How many facts a part holds, current and Past. */
export function factCount(part: Pick<MemoryPart, "facts" | "pastCount"> | null | undefined): { current: number; past: number } {
  return { current: part?.facts.length ?? 0, past: part?.pastCount ?? 0 };
}

/** A part as the target of an add, a share or Forget everything. */
export function partTarget(part: Pick<MemoryPart, "scope" | "team" | "project">): MemoryTarget {
  return { scope: part.scope, teamId: part.team?.id, projectId: part.project?.id };
}

/** "3 memories", "1 memory". */
export function memoriesCount(count: number): string {
  return `${count} ${count === 1 ? "memory" : "memories"}`;
}

/**
 * Forget everything's confirmation ("Settings › Memory"): "Forget everything Otterflo remembers
 * for Fernway? 24 memories and 9 in Past. …"
 */
export function forgetAllText(where: string, current: number, past: number): { title: string; body: string; action: string } {
  const counts = past > 0 ? `${memoriesCount(current)} and ${past} in Past` : memoriesCount(current);
  return {
    title: `Forget everything Otterflo remembers for ${where}?`,
    body: `${counts}. Agents stop using them now. You can restore them from the file's history.`,
    action: `Forget ${memoriesCount(current + past)}`,
  };
}

// Which MEMORY.md files are memory -----------------------------------------------------------

const segmentsOf = (path: string) => path.split("/").filter(Boolean);

/**
 * Whether a file at `path` is a memory file ("Scopes"): `MEMORY.md` (any case) at the top of a
 * team folder, at the top of Private, or in a folder that holds `project.md`. Anywhere else it is
 * an ordinary file. `isProjectFolder` says whether a folder path holds a `project.md`.
 */
export function isMemoryFilePath(path: string, isProjectFolder: (folderPath: string) => boolean = () => false): boolean {
  const segments = segmentsOf(path);
  if (segments.length < 2) return false;
  if (segments[segments.length - 1]!.toLowerCase() !== "memory.md") return false;
  if (segments.length === 2) return true;
  return isProjectFolder(`/${segments.slice(0, -1).join("/")}`);
}

/** Which part a memory file's path belongs to, by its first folder: a teamspace's name, or Private. */
export function memoryFilePlace(path: string): { team: string | null; private: boolean } {
  const first = segmentsOf(path)[0] ?? "";
  return first.toLowerCase() === "private" ? { team: null, private: true } : { team: first || null, private: false };
}

// The metadata comment ----------------------------------------------------------------------

/** The `key=value` pairs of a fact's metadata comment ("The metadata"), forgiving as the API's reader. */
export function readMetadata(comment: string): Record<string, string> {
  const inner = comment.replace(/^<!--/, "").replace(/--!?>$/, "").trim();
  const pairs: Record<string, string> = {};
  for (const token of inner.split(/\s+/)) {
    const index = token.indexOf("=");
    if (index > 0) pairs[token.slice(0, index)] = token.slice(index + 1);
  }
  return pairs;
}

/** Whether an inline HTML comment is Otterflo's memory metadata (it has an `id=m_…` or `h_…`). */
export function isMemoryComment(raw: string): boolean {
  return /^<!--/.test(raw) && /\bid=[mh]_[0-9a-z]+/.test(raw);
}

/**
 * A memory file's text as Otterflo writes it, from its rows: for the For Agents view when the
 * file itself can't be read (the workspace's has its own route).
 */
export function memoryFileText(part: Pick<MemoryPart, "facts" | "past">): string {
  const line = (memory: Memory) => {
    const pairs = [
      `id=${memory.id}`,
      `since=${memory.since}`,
      memory.until ? `until=${memory.until}` : null,
      memory.source?.id ? `source=${memory.source.type}:${memory.source.id}` : null,
      memory.confirmedBy.length ? `confirmedBy=${memory.confirmedBy.map((who) => `user:${who.userId}`).join(",")}` : null,
      `kind=${memory.kind}`,
      memory.replaces ? `replaces=${memory.replaces}` : null,
      memory.hidden ? "hidden=1" : null,
    ].filter(Boolean);
    return `- ${memory.text} <!-- ${pairs.join(" ")} -->`;
  };
  const head = "# What Otterflo remembers\n\n<!-- otterflo:memory v1. One fact per line. Otterflo keeps the comment at the end of each line; change the words freely. Facts that changed move to Past. -->\n";
  const past = part.past.length ? `\n\n## Past\n\n${part.past.map(line).join("\n")}` : "";
  return `${head}\n${part.facts.map(line).join("\n")}${past}\n`;
}

// Never stored, as a heads-up while typing ---------------------------------------------------

/** The API's words for a fact it won't keep (contracts/memory.md, "Never stored"). */
export const SECRET_WARNING = "That looks like a password or key, so Otterflo won't remember it. Keep secrets in Settings › Secrets.";

/** Key and token shapes, the same the API refuses. */
const KEY_SHAPES: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}/,
  /\bof[kdr]_[A-Za-z0-9_-]{8,}/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
];

/** Bits per character: a long run above 3.5 that mixes cases and digits reads as generated. */
function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const share = count / text.length;
    bits -= share * Math.log2(share);
  }
  return bits;
}

const NOT_A_VALUE = new Set("is was are in on at the a an kept stored saved managed shared set changed reset never not only always with by for to from here there".split(" "));
const CREDENTIAL = /\b(pass(?:word|code|phrase)s?|pins?|recovery codes?|one[- ]time codes?|secrets?|tokens?|api[ _-]?keys?|access keys?|private keys?|credentials?)\b\s*(?:is|was|are|:|=)\s*["'`]?([^\s"'`]+)/gi;

/**
 * Whether a fact looks like it holds a password, key or token: a heads-up in the dialog before
 * saving. The API's check (`memory_refused`) is the rule; this only warns sooner.
 */
export function looksLikeSecret(text: string): boolean {
  if (KEY_SHAPES.some((shape) => shape.test(text))) return true;
  for (const [run] of text.matchAll(/[A-Za-z0-9_-]{24,}/g)) {
    if (/[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run) && entropy(run) > 3.5) return true;
  }
  for (const match of text.matchAll(CREDENTIAL)) {
    const value = match[2]!.replace(/[.,;!?)]+$/, "");
    if (value.length >= 3 && !NOT_A_VALUE.has(value.toLowerCase()) && (/\d/.test(value) || /[^A-Za-z]/.test(value) || value.length >= 8)) return true;
  }
  return false;
}
