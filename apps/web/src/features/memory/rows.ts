/*
 * The Guide's memory rows as plain functions (contracts/memory.md, "UI contract"): which forgotten
 * memories belong to a part, a suggestion's words, short times, and the Inbox's rows. Kept apart
 * from the components so the rules are tested without a browser.
 */
import type { ForgottenMemory, MemoryPart, MemoryScope, MemorySuggestion } from "./types";
import { placeLabel, sourceChip } from "./model";

/** "now", "4m ago", "2h ago", "3d ago", "Nov 3": a row's right edge. */
export function agoShort(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const ms = now.getTime() - Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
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
