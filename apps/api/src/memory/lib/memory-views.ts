// The REST shapes of memory (contracts/memory.md, "REST", "Shapes"): a Memory, a Part (one memory
// file), a Suggestion and a memory note, and the small rules that decide them per reader.
// Framework-free.
import { MAX_CURRENT, MAX_CURRENT_WORKSPACE, MAX_FILE_BYTES, MAX_PAST } from './memory-limits.js';
import type { MemoryScope, SourceType } from './memory-scope.js';

/** Undo is open to the person whose work a save came from for this long (contracts/memory.md, "Saved, with Undo"). */
export const UNDO_DAYS = 7;
/** A forgotten fact can be restored for this long. */
export const RESTORE_DAYS = 30;
/** `savedAt` is known for Otterflo's saves of this long ago (memory_notes are kept 90 days). */
export const NOTE_DAYS = 90;
/** The answer to an API key or a run token that tries to change a memory. */
export const SIGNED_IN_ONLY = 'Memories change by a person, in Otterflo.';

export interface Named {
  id: string;
  name: string;
}

/** A source as one reader sees it: open, with its title and link, or only its kind. */
export type SourceView = { type: SourceType; id: string; title: string; url: string | null; open: true } | { type: SourceType; open: false };

export interface PersonView {
  userId: string;
  name: string;
}

export interface AddedByView {
  userId: string | null;
  name: string;
  agent: { id: string; name: string } | null;
}

/** `Memory` (contracts/memory.md, "Shapes"). `shareTo` and `hidden` are there only for the memory's person. */
export interface MemoryView {
  id: string;
  text: string;
  kind: string;
  scope: MemoryScope;
  team: Named | null;
  project: Named | null;
  path: string;
  section: 'current' | 'past';
  since: string;
  until: string | null;
  source: SourceView | null;
  confirmedBy: PersonView[];
  addedBy: AddedByView | null;
  savedAt: string | null;
  replaces: string | null;
  shareTo?: string | null;
  hidden?: boolean;
  /** The line fails "Never stored": agents never see it ("This looks like a password or key"). */
  secret: boolean;
  url: string;
  canEdit: boolean;
  canUndo: boolean;
}

/** `Part`: one memory file. */
export interface PartView {
  scope: MemoryScope;
  team: Named | null;
  project: Named | null;
  path: string;
  nodeId: string | null;
  version: number;
  canEdit: boolean;
  facts: MemoryView[];
  past: MemoryView[];
  pastCount: number;
  limits: { facts: number; past: number; bytes: number };
  problem: 'over_limit' | 'unreadable' | null;
}

export interface SuggestionView {
  id: string;
  kind: 'memory_suggestion';
  scope: 'workspace' | 'team' | 'project';
  team: Named | null;
  project: Named | null;
  text: string;
  factKind: string;
  since: string;
  /** The memory it replaces, and its words ("Replaces: …"). */
  replaces: string | null;
  replacesText: string | null;
  source: SourceView | null;
  asker: { person: PersonView; agent: { id: string; name: string } | null; runId: string | null };
  from: 'extraction' | 'remember' | 'share' | 'person';
  status: 'pending' | 'deciding' | 'added' | 'dismissed' | 'expired';
  decidedBy: PersonView | null;
  memoryId: string | null;
  reason: string | null;
  canAnswer: boolean;
  createdAt: string;
  expiresAt: string;
  handledAt: string | null;
}

/** A memory note: the chat's or task's line (contracts/memory.md, "The chat line"). */
export interface MemoryNoteView {
  id: string;
  action: 'saved' | 'replaced' | 'suggested' | 'kept_personal';
  scope: MemoryScope;
  team: Named | null;
  project: Named | null;
  /** Where it went, as the line names it: "Fernway", "Spring launch", "you", "Acme Studio". */
  where: string;
  text: string | null;
  was: string | null;
  memoryId: string | null;
  suggestionId: string | null;
  /** Personal notes only, to their person: the scope Share offers. */
  shareTo?: { scope: 'workspace' | 'team' | 'project'; id: string | null; name: string } | null;
  hidden?: boolean;
  runId: string | null;
  createdAt: string;
  undone: boolean;
  canUndo: boolean;
}

/** A file's limits: the workspace's holds fewer current facts. */
export function limitsOf(scope: MemoryScope): PartView['limits'] {
  return { facts: scope === 'workspace' ? MAX_CURRENT_WORKSPACE : MAX_CURRENT, past: MAX_PAST, bytes: MAX_FILE_BYTES };
}

/** `/w/{ws}/guide#memory-<id>` (contracts/web-addresses.md). */
export function memoryUrl(webUrl: string, slug: string, memoryId: string): string {
  return `${webUrl.replace(/\/+$/, '')}/w/${slug}/guide#memory-${memoryId}`;
}

/** Whether a date (YYYY-MM-DD or a Date) is within `days` of `now`. */
export function within(at: Date | string | null | undefined, days: number, now = new Date()): boolean {
  if (!at) return false;
  const time = new Date(at).getTime();
  return Number.isFinite(time) && now.getTime() - time <= days * 86_400_000;
}

/**
 * Whether the words of an edit differ only by a date or a number, the case where the Guide checks
 * "It changed (keep the old one in Past)" by default (contracts/memory.md, "UI contract", Edit).
 */
export function changedByDateOrNumber(before: string, after: string): boolean {
  const skeleton = (text: string) =>
    text
      .replace(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/gi, '#')
      .replace(/\d+([.,:/-]\d+)*/g, '#')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  return before !== after && skeleton(before) === skeleton(after);
}

/** What a note's line names its place: the project, the teamspace, the workspace, or "you". */
export function noteWhere(scope: MemoryScope, names: { team: string | null; project: string | null; workspace: string }): string {
  if (scope === 'personal') return 'you';
  if (scope === 'project') return names.project ?? names.team ?? names.workspace;
  if (scope === 'team') return names.team ?? names.workspace;
  return names.workspace;
}

/** A source's title for a reader who can open it (contracts/memory.md, "Sources"). */
export function sourceTitle(type: SourceType, info: { title?: string | null; agentName?: string | null; taskId?: string | null; author?: string | null; name?: string | null }): string {
  switch (type) {
    case 'chat':
      return info.title?.trim() || 'New chat';
    case 'run':
      return info.taskId ? `${info.agentName ?? 'An agent'}'s run on ${info.taskId}` : `${info.agentName ?? 'An agent'}'s run`;
    case 'task':
      return info.taskId ?? info.title ?? 'A task';
    case 'comment':
      return info.taskId ? `${info.author ?? 'Someone'}'s comment on ${info.taskId}` : `${info.author ?? 'Someone'}'s comment`;
    case 'file':
      return info.name ?? 'A file';
    case 'person':
      return `Added by ${info.name ?? 'a former member'}`;
  }
}
