// Who sees what in search (contracts/search.md, "Who sees what"): the reader's folders, the kinds
// they may find, and which chats, worked out from their access now and, for an agent run, what
// the run reaches. The SQL in SearchQueryService applies it. Framework-free.
import type { RootAccess } from '../../sharing/lib/hidden-parts.js';
import type { DocumentKind } from '../entities/search-document.entity.js';

export const RESULT_KINDS = ['file', 'task', 'chat'] as const;
export type ResultKind = (typeof RESULT_KINDS)[number];

/** The rows each kind of result is made of. */
export const DOCUMENT_KINDS_OF: Readonly<Record<ResultKind, readonly DocumentKind[]>> = {
  file: ['file'],
  // A task run's summary is found as its task (contracts/memory.md, "recall").
  task: ['task', 'comment', 'run'],
  chat: ['chat', 'message'],
};

/** Which chats a reader finds. */
export type ChatReach = { kind: 'all' } | { kind: 'none' } | { kind: 'one'; chatId: string };

export interface ReaderScope {
  /** The person, by user id: chats are theirs or shared with them. */
  userId: string;
  /** Every share root (owners and admins, unless narrowed), or only `roots`. */
  all: boolean;
  roots: string[];
  /** The rows to search; empty finds nothing. */
  documentKinds: DocumentKind[];
  chats: ChatReach;
}

/** An agent run's reach (src/mcp/lib/run-scope.ts): a task run's team folder, or a chat run's chat. */
export type RunReach = { kind: 'task'; rootId: string; teamName: string } | { kind: 'chat'; chatId: string | null };

export class ScopeError extends Error {
  constructor(
    readonly reason: 'team' | 'run',
    message: string,
  ) {
    super(message);
    this.name = 'ScopeError';
  }
}

const canOpen = (access: RootAccess, rootId: string) => access.all || access.roots.has(rootId);

/**
 * What a person, or an agent run acting for them, finds. It only ever narrows `access`:
 * - `team`: files and tasks in that team folder only, no chats (no chat is in a team);
 * - a task run: its team folder only, no chats;
 * - a chat run: chats only the run's own chat (an agent could otherwise copy another chat's text
 *   into this one, where hidden parts, which follow folders, wouldn't hide it).
 * Throws ScopeError when the team folder is one the person can't open.
 */
export function readerScope(input: {
  userId: string;
  access: RootAccess;
  kinds?: readonly ResultKind[];
  team?: { rootId: string; name: string } | null;
  run?: RunReach | null;
}): ReaderScope {
  const kinds = new Set<ResultKind>(input.kinds?.length ? input.kinds : RESULT_KINDS);
  let all = input.access.all;
  let roots = [...input.access.roots];
  let chats: ChatReach = { kind: 'all' };
  const only = (rootId: string) => {
    all = false;
    roots = [rootId];
    kinds.delete('chat');
    chats = { kind: 'none' };
  };
  const run = input.run ?? null;
  if (run?.kind === 'task') {
    if (!canOpen(input.access, run.rootId)) {
      throw new ScopeError('run', `This run's person can no longer reach the ${run.teamName} folder, so this run can't search it.`);
    }
    if (input.team && input.team.rootId !== run.rootId) {
      throw new ScopeError('run', `This run works in the ${run.teamName} team only. Leave out team, or use ${run.teamName}.`);
    }
    only(run.rootId);
  } else if (input.team) {
    if (!canOpen(input.access, input.team.rootId)) {
      throw new ScopeError('team', `Join the ${input.team.name} team to search its folder.`);
    }
    only(input.team.rootId);
  }
  if (run?.kind === 'chat' && chats.kind === 'all') chats = run.chatId ? { kind: 'one', chatId: run.chatId } : { kind: 'none' };
  if (chats.kind === 'none') kinds.delete('chat');
  return {
    userId: input.userId,
    all,
    roots,
    documentKinds: RESULT_KINDS.filter((kind) => kinds.has(kind)).flatMap((kind) => DOCUMENT_KINDS_OF[kind]),
    chats,
  };
}

/** The kind of result a row makes. */
export function resultKindOf(kind: DocumentKind): ResultKind {
  if (kind === 'file') return 'file';
  if (kind === 'task' || kind === 'comment' || kind === 'run') return 'task';
  return 'chat';
}
