// Jump back in (contracts/product-api.md, "Files Home"): the files a person most likely wants next,
// each with its reason. Files an agent changed for them that wait for their Keep come first; then
// the rest, newest first: someone commented, someone shared it with them, or they edited it.
// Framework-free.
import { BUILT_IN_AGENT_ID } from '@otterflo/agent-registry';
import { type ChangeEvent, isHiddenPath } from './changes.js';

export const SUGGESTION_REASONS = ['agent_changed', 'commented', 'shared', 'edited'] as const;
export type SuggestionReason = (typeof SUGGESTION_REASONS)[number];

/** How far back `commented` and `shared` reach. */
export const RECENT_REASON_MS = 14 * 24 * 60 * 60_000;
/** Most suggestions, and most of them `agent_changed`. */
export const MAX_SUGGESTIONS = 8;
export const MAX_AGENT_CHANGED = 3;

/** The file as it is now. */
export interface SuggestedFile {
  nodeId: string;
  rootId: string;
  name: string;
  path: string;
  nodeKind: 'folder' | 'file';
  mediaType: string | null;
  version: number | null;
}

export interface Suggestion extends SuggestedFile {
  reason: SuggestionReason;
  /** When what the reason says happened. */
  at: string;
  /** Who the reason is about: the agent and its person, the commenter, who shared it. Null for `edited`. */
  by: { userId: string | null; name: string; agent: { id: string; name: string } | null } | null;
  /** `agent_changed`: the run that made the change, when it was recorded. */
  runId: string | null;
}

const EDITS = new Set(['create', 'update', 'restore']);

const fileOf = (event: ChangeEvent): SuggestedFile => ({
  nodeId: event.nodeId,
  rootId: event.rootId,
  name: event.name,
  path: event.path,
  nodeKind: event.nodeKind,
  mediaType: event.mediaType,
  version: event.version,
});

/**
 * The newest change of each file among the visible events (newest first), for files that are
 * still there: their newest change isn't a delete. Folders are left out; a design's files stand
 * for it, and clients show them as the design.
 */
export function newestOfFiles(visible: readonly ChangeEvent[]): Map<string, ChangeEvent> {
  const newest = new Map<string, ChangeEvent>();
  for (const event of visible) if (!newest.has(event.nodeId)) newest.set(event.nodeId, event);
  for (const [nodeId, event] of newest) if (event.kind === 'delete' || event.nodeKind !== 'file') newest.delete(nodeId);
  return newest;
}

/** Setup put it there: Otterflo's agent writes in a run of its own everywhere else. Nobody has touched such a file yet. */
const isSetup = ({ by }: ChangeEvent) => by.agent?.id === BUILT_IN_AGENT_ID && by.runId === null;

/** The files whose newest change an agent made for the reader: `agent_changed` if they haven't reviewed that version. */
export function agentChangedFor(newest: ReadonlyMap<string, ChangeEvent>, userId: string): ChangeEvent[] {
  return [...newest.values()].filter((event) => event.by.agent && !isSetup(event) && event.by.userId === userId && EDITS.has(event.kind) && event.version !== null);
}

/**
 * Suggestions from the change events: `agent_changed` for the files `agentChangedFor` found whose
 * newest version the reader hasn't reviewed, `shared` for files someone else moved out of their
 * My files into the reader's view lately, `edited` for files the reader made, saved or restored.
 * `personRoots` maps each My files root to its person; `reviewed` is the newest version the
 * reader kept or rewound of a file.
 */
export function changeSuggestions(
  visible: readonly ChangeEvent[],
  input: { userId: string; personRoots: ReadonlyMap<string, string>; reviewed: (nodeId: string) => number | null; now: Date },
): Suggestion[] {
  const newest = newestOfFiles(visible);
  const suggestions: Suggestion[] = [];
  for (const event of agentChangedFor(newest, input.userId)) {
    if ((input.reviewed(event.nodeId) ?? 0) >= event.version!) continue;
    suggestions.push({ ...fileOf(event), reason: 'agent_changed', at: event.at, by: { userId: event.by.userId, name: event.by.name, agent: event.by.agent }, runId: event.by.runId });
  }
  const shared = new Set<string>();
  const edited = new Set<string>();
  const recent = input.now.getTime() - RECENT_REASON_MS;
  for (const event of visible) {
    const now = newest.get(event.nodeId);
    if (!now) continue;
    const owner = event.fromRootId ? input.personRoots.get(event.fromRootId) : undefined;
    if (event.kind === 'move' && owner && owner !== input.userId && event.by.userId !== input.userId && Date.parse(event.at) >= recent && !shared.has(event.nodeId)) {
      shared.add(event.nodeId);
      suggestions.push({ ...fileOf(now), reason: 'shared', at: event.at, by: { userId: event.by.userId, name: event.by.name, agent: event.by.agent }, runId: null });
    }
    if (event.by.userId === input.userId && !event.by.agent && EDITS.has(event.kind) && !edited.has(event.nodeId)) {
      edited.add(event.nodeId);
      suggestions.push({ ...fileOf(now), reason: 'edited', at: event.at, by: null, runId: null });
    }
  }
  return suggestions;
}

/**
 * Jump back in, in order: `agent_changed` first (newest first, at most `maxAgent`), then every other
 * reason newest first. One suggestion per file, its first; at most `limit`.
 */
export function rankSuggestions(candidates: readonly Suggestion[], limit = MAX_SUGGESTIONS, maxAgent = MAX_AGENT_CHANGED): Suggestion[] {
  const newestFirst = (a: Suggestion, b: Suggestion) => Date.parse(b.at) - Date.parse(a.at) || a.nodeId.localeCompare(b.nodeId);
  const agent = candidates.filter((each) => each.reason === 'agent_changed').sort(newestFirst).slice(0, maxAgent);
  const rest = candidates.filter((each) => each.reason !== 'agent_changed').sort(newestFirst);
  const seen = new Set<string>();
  const ranked: Suggestion[] = [];
  for (const suggestion of [...agent, ...rest]) {
    if (ranked.length === limit) break;
    if (seen.has(suggestion.nodeId)) continue;
    seen.add(suggestion.nodeId);
    ranked.push(suggestion);
  }
  return ranked;
}

/** A suggested file as the storage service has it now, for the reader. */
export interface LiveFile {
  rootId: string;
  name: string;
  path: string;
  version?: number | null;
}

/**
 * The suggestions whose files are still there for the reader, at most `limit`. A file that's gone
 * (deleted itself, or with the folder it was in, which leaves no change of its own), that moved
 * where the reader can't open it, or that is now hidden has no entry in `live` (or a hidden path
 * there), and goes. `live` is null when the storage service didn't answer: then nothing is
 * dropped, rather than everything.
 */
export function stillThere(suggestions: readonly Suggestion[], live: ReadonlyMap<string, LiveFile> | null, limit = MAX_SUGGESTIONS): Suggestion[] {
  if (!live) return suggestions.slice(0, limit);
  const kept: Suggestion[] = [];
  for (const suggestion of suggestions) {
    if (kept.length === limit) break;
    const file = live.get(suggestion.nodeId);
    if (file && !isHiddenPath(file.path)) kept.push(suggestion);
  }
  return kept;
}
