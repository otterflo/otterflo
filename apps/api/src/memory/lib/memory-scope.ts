// Where a memory applies (contracts/memory.md, "Scopes"): the workspace, a teamspace (`team`), a
// project, or one person; their keys in the index's tables; which places are memory files; and
// the typed links of `source`. Framework-free.
import { MEMORY_FILE } from './memory-limits.js';

export type MemoryScope = 'workspace' | 'team' | 'project' | 'personal';
export const MEMORY_SCOPES: readonly MemoryScope[] = ['workspace', 'team', 'project', 'personal'];

/** A scope, with what names it. */
export interface ScopeRef {
  scope: MemoryScope;
  teamId: string | null;
  projectId: string | null;
  /** A personal scope's person. */
  userId: string | null;
}

export const WORKSPACE_SCOPE: ScopeRef = { scope: 'workspace', teamId: null, projectId: null, userId: null };

/**
 * The transaction lock (`pg_advisory_xact_lock(hashtext(key))`) on one person's personal memory in
 * a workspace. Indexing their file and their leaving both take it, so a file read as they leave is
 * never indexed after the leave deleted it (contracts/memory.md, "Leaving the workspace").
 */
export const personalMemoryLock = (workspaceId: string, userId: string): string => `memory:personal:${workspaceId}:${userId}`;

/** `workspace`, `team:<id>`, `project:<id>` or `personal:<userId>`: how the tables name a scope. */
export function scopeKey(ref: Pick<ScopeRef, 'scope' | 'teamId' | 'projectId' | 'userId'>): string {
  switch (ref.scope) {
    case 'workspace':
      return 'workspace';
    case 'team':
      return `team:${ref.teamId}`;
    case 'project':
      return `project:${ref.projectId}`;
    case 'personal':
      return `personal:${ref.userId}`;
  }
}

/** A `shareTo` value: the shared scope a personal memory would have gone to. */
export function shareToOf(ref: Pick<ScopeRef, 'scope' | 'teamId' | 'projectId'>): string | null {
  if (ref.scope === 'workspace') return 'workspace';
  if (ref.scope === 'team' && ref.teamId) return `team:${ref.teamId}`;
  if (ref.scope === 'project' && ref.projectId) return `project:${ref.projectId}`;
  return null;
}

/** A `shareTo` read back, or null when it isn't one. */
export function parseShareTo(value: string | null | undefined): { scope: 'workspace' | 'team' | 'project'; id: string | null } | null {
  if (!value) return null;
  if (value === 'workspace') return { scope: 'workspace', id: null };
  const match = /^(team|project):([0-9a-f-]{36})$/i.exec(value);
  return match ? { scope: match[1] as 'team' | 'project', id: match[2]!.toLowerCase() } : null;
}

/** Whether a name is MEMORY.md, in any letter case (as AGENTS.md is read). */
export const isMemoryFileName = (name: string): boolean => name.toLowerCase() === MEMORY_FILE.toLowerCase();

/** The names of a workspace path. */
const namesOf = (path: string) => path.split('/').filter(Boolean);

export const parentPath = (path: string): string => {
  const names = namesOf(path);
  return names.length <= 1 ? '/' : `/${names.slice(0, -1).join('/')}`;
};

/**
 * Which memory a file at `path` is (contracts/memory.md, "Only those places are memory"): its
 * team folder's top MEMORY.md (`team`), a person root's top one (`personal`), or one beside a
 * project's project.md (`project`, when `projectFolder` says its folder holds one). Anything else,
 * null: an ordinary file.
 */
export function memoryPlace(input: { path: string; root: 'team' | 'person' | 'other'; projectFolder: boolean }): Exclude<MemoryScope, 'workspace'> | null {
  const names = namesOf(input.path);
  if (!names.length || !isMemoryFileName(names.at(-1)!)) return null;
  if (input.root === 'person') return names.length === 2 ? 'personal' : null;
  if (input.root !== 'team') return null;
  if (names.length === 2) return 'team';
  return input.projectFolder ? 'project' : null;
}

// --- sources ---------------------------------------------------------------------------------------

export type SourceType = 'chat' | 'run' | 'task' | 'comment' | 'file' | 'person';

/** A `source` read: `{ type, id, sub }` (a chat's message, a file's version). */
export interface SourceRef {
  type: SourceType;
  id: string;
  sub: string | null;
}

/** A typed link (contracts/memory.md, "Sources"), or null when it isn't one. */
export function parseSource(value: string | null | undefined): SourceRef | null {
  if (!value) return null;
  const colon = value.indexOf(':');
  if (colon <= 0) return null;
  const type = value.slice(0, colon) as SourceType;
  const rest = value.slice(colon + 1);
  if (!rest) return null;
  switch (type) {
    case 'chat': {
      const [id, sub] = rest.split('/');
      return id ? { type, id, sub: sub || null } : null;
    }
    case 'file': {
      const at = rest.lastIndexOf('@');
      return at > 0 ? { type, id: rest.slice(0, at), sub: rest.slice(at + 1) || null } : { type, id: rest, sub: null };
    }
    case 'run':
    case 'task':
    case 'comment':
    case 'person':
      return { type, id: rest, sub: null };
    default:
      return null;
  }
}

/** A typed link written back. */
export function sourceText(ref: SourceRef): string {
  if (ref.type === 'chat') return ref.sub ? `chat:${ref.id}/${ref.sub}` : `chat:${ref.id}`;
  if (ref.type === 'file') return ref.sub ? `file:${ref.id}@${ref.sub}` : `file:${ref.id}`;
  return `${ref.type}:${ref.id}`;
}

/** `user:<id>` entries of `confirmedBy`. */
export const userRef = (userId: string) => `user:${userId}`;
export const userOfRef = (ref: string): string | null => (ref.startsWith('user:') ? ref.slice(5) || null : null);
