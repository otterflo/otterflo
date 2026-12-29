/*
 * The Guide's memory rows as plain functions (contracts/memory.md, "UI contract"): whom a fact is from
 * and when, which forgotten memories belong to a part, a suggestion's words, and the Inbox's rows. Kept
 * apart from the components so the rules are tested without a browser.
 */
import { BUILT_IN_AGENT_ID } from "@/lib/agents";
import { at } from "@/lib/links";
import { firstName } from "@/lib/storage/authors";
import type { InboxCrumb, InboxLine } from "@/features/inbox/rows";
import type { ForgottenMemory, Memory, MemoryPart, MemoryScope, MemorySuggestion } from "./types";
import { placeLabel, shortDate, sourceChip } from "./model";

const DAY = 24 * 60 * 60_000;

const whenOf = ({ savedAt, since }: Pick<Memory, "savedAt" | "since">) => Date.parse(savedAt ?? since) || 0;

/** The day a fact is from: when Otterflo saved it, else what its line in the file says. */
export function factDay({ savedAt, since }: Pick<Memory, "savedAt" | "since">): string {
  if (!savedAt) return since;
  const at = new Date(savedAt);
  const two = (part: number) => String(part).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** A file's facts, the newest first. A new one goes to the end of the file, so of one day the later line is the newer. */
export function newestFirst(facts: readonly Memory[]): Memory[] {
  return [...facts].reverse().sort((a, b) => whenOf(b) - whenOf(a));
}

/** An agent saved it in the last 7 days, so taking it away is an Undo. */
export function isFresh({ addedBy, savedAt }: Pick<Memory, "addedBy" | "savedAt">, now: Date): boolean {
  return Boolean(addedBy?.agent && savedAt) && now.getTime() - Date.parse(savedAt!) < 7 * DAY;
}

/** Whom a fact is from, for its row: the first name of who confirmed it, else of who wrote it or whom an agent saved it for. */
export function whoSaid({ confirmedBy, addedBy }: Pick<Memory, "confirmedBy" | "addedBy">): string {
  return firstName((confirmedBy[0] ?? addedBy)?.name ?? "");
}

/** The story behind it, in a tooltip: who saved it, for whom, when, and who said yes. */
export function sourceStory(memory: Pick<Memory, "addedBy" | "savedAt" | "since" | "source"> & Partial<Pick<Memory, "hidden" | "confirmedBy">>): string {
  if (memory.hidden) return "Only you can see where this came from.";
  const by = memory.addedBy;
  const when = memory.savedAt ? new Date(memory.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : shortDate(memory.since);
  const saved = !by ? `In the file since ${when}.` : by.agent ? `${by.agent.name} saved it for ${by.name} on ${when}.` : `${by.name} added it on ${when}.`;
  const [first, ...others] = memory.confirmedBy ?? [];
  if (!first || (by && !by.agent && by.userId === first.userId)) return saved;
  return `${saved} Confirmed by ${first.name}${others.length > 0 ? ` and ${others.length} more` : ""}.`;
}

type Where = { scope: MemoryScope; team: { id: string } | null; project: { id: string } | null };

/** Whether two places are the same memory file. */
export function samePlace(a: Where, b: Where): boolean {
  if (a.scope !== b.scope) return false;
  if (a.scope === "project") return a.project?.id === b.project?.id;
  if (a.scope === "team") return a.team?.id === b.team?.id;
  return true;
}

/** The forgotten memories of one file, newest first. */
export function forgottenOf(items: readonly ForgottenMemory[] | undefined, part: Where): ForgottenMemory[] {
  return (items ?? []).filter((item) => samePlace(item, part)).sort((a, b) => Date.parse(b.forgottenAt) - Date.parse(a.forgottenAt));
}

/** "Hearth & Co.", "Spring launch", "How we work": where a suggestion would go. */
export function suggestionPlace(item: Pick<MemorySuggestion, "scope" | "team" | "project">): string {
  return item.scope === "workspace" ? "How we work" : placeLabel(item);
}

/** "Otterflo suggests remembering for Hearth & Co.", "Sam Taylor suggests remembering for How we work". */
export function suggestionHeading(item: Pick<MemorySuggestion, "scope" | "team" | "project" | "asker" | "from">): string {
  const who = item.from === "person" || item.from === "share" ? item.asker.person.name : (item.asker.agent?.name ?? "Otterflo");
  return `${who} suggests remembering for ${suggestionPlace(item)}`;
}

/**
 * Where a suggestion came from: "From HRTH-6 · Alex Morgan's run" for a run on a task, else the
 * source chip's words ("From Launch timing"), or nothing for a person's own Suggest.
 */
export function suggestionFrom(item: Pick<MemorySuggestion, "source" | "asker">): string | null {
  const source = item.source;
  if (!source) return null;
  if (source.type === "run" && source.open && source.title) {
    const task = /\bon ([A-Z][A-Z0-9]*-\d+)\b/.exec(source.title)?.[1];
    if (task) return `From ${task} · ${item.asker.person.name}'s run`;
  }
  const chip = sourceChip(source);
  if (!chip) return null;
  return /^(From|Added by) /.test(chip.label) ? chip.label : `From ${chip.label}`;
}

/** "Remember for Fernway?": the Inbox row's chip. */
export function inboxChip(item: Pick<MemorySuggestion, "scope" | "team" | "project">): string {
  return `Remember for ${suggestionPlace(item)}?`;
}

/** The pending suggestions the person may answer (not the ones they only asked), newest first. */
export function pendingSuggestions(items: readonly MemorySuggestion[] | undefined): MemorySuggestion[] {
  return (items ?? [])
    .filter((item) => item.status === "pending" && item.canAnswer !== false)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** The Inbox's memory rows: every pending suggestion needs the person; answered ones leave. */
export interface MemoryInboxRow {
  key: string;
  at: string;
  item: MemorySuggestion;
}

export function memoryInboxRows(items: readonly MemorySuggestion[] | undefined): MemoryInboxRow[] {
  return pendingSuggestions(items).map((item) => ({ key: `memory:${item.id}`, at: item.createdAt, item }));
}

/** A suggestion as a line in the Inbox's side panel: where it would go, who suggests it, and the words. */
export function memoryLine({ item }: MemoryInboxRow): InboxLine {
  const { person, agent } = item.asker;
  const byPerson = item.from === "person" || item.from === "share";
  return {
    face: byPerson ? { person } : { agent: { id: agent?.id ?? BUILT_IN_AGENT_ID } },
    title: inboxChip(item),
    from: byPerson ? person.name : (agent?.name ?? "Otterflo"),
    note: item.text,
    teamId: item.team?.id ?? null,
  };
}

/** "Guide › Marketing". */
export const memoryCrumbs = ({ item }: MemoryInboxRow): InboxCrumb[] => [{ label: "Guide", icon: "memory", leads: { target: at.guide() } }, { label: suggestionPlace(item) }];

/** How many current facts a Guide part holds, its projects' included. */
export function currentCount(own: Pick<MemoryPart, "facts"> | null, projects: readonly Pick<MemoryPart, "facts">[]): number {
  return (own?.facts.length ?? 0) + projects.reduce((sum, part) => sum + part.facts.length, 0);
}

/** A file's problem, in a person's words, or null. */
export function problemLine(problem: MemoryPart["problem"]): string | null {
  if (problem === "over_limit") return "This file is over 64 KB, so Otterflo reads only the start.";
  if (problem === "unreadable") return "Otterflo can't read this file.";
  return null;
}

/** Appends a memory to a person's own instructions as a bullet ("Make it an instruction"). */
export function withInstruction(content: string, fact: string): string {
  const body = content.replace(/\s+$/, "");
  const line = `- ${fact.trim()}`;
  return body ? `${body}\n${line}\n` : `${line}\n`;
}

/** The Settings row's line for a teamspace: "3 memories · 1 waiting for an OK", "Nothing yet". */
export function teamMemoryLine(current: number, waiting: number): string {
  const memories = current === 0 ? null : `${current} ${current === 1 ? "memory" : "memories"}`;
  const asks = waiting === 0 ? null : `${waiting} waiting for an OK`;
  return [memories, asks].filter(Boolean).join(" · ") || "Nothing yet";
}
