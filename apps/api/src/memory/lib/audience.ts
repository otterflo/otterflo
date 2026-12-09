// The audience rule (contracts/memory.md, "The audience rule"): a memory may go to a scope only
// when everyone who can open that scope's file could already read everything it was learned from.
// One function decides it for extraction, remember and Share's defaults. Framework-free.

/** Where something was said or done, and what it drew on before. */
export interface Evidence {
  /**
   * Where it was said: a task's work (seen by who can open its team folder), a chat (its readers
   * now: creator and members), or a conversation only its person reads (a local session, an API
   * key, a person's own add).
   */
  said: { kind: 'task'; rootId: string } | { kind: 'chat'; readers: readonly string[] } | { kind: 'person' };
  /** Share roots the run had used before (`source_roots`, `run_roots`). */
  roots: readonly string[];
  /** Chats whose messages it used (`source_chats`): each chat's readers. */
  chats: ReadonlyArray<readonly string[]>;
  /**
   * Something only its person may see was used: their own plugin account (Each person included),
   * a hidden part, a file in their Private, a data source look.
   */
  personalOnly: boolean;
  /**
   * Something not every reader may see, though not only its person: a workspace plugin account a
   * run used. It keeps a candidate personal (with Share), never shared on its own.
   */
  restricted?: boolean;
}

/** Who can open a scope's file. */
export interface Audience {
  /** Every person who can open it now. */
  people: readonly string[];
}

/** `pass`: it may go there. `personal`: it stays its person's, with Share. `hidden`: its person's for good. */
export type AudienceDecision = 'pass' | 'personal' | 'hidden';

/**
 * Decides where a candidate may go. `canOpen(userId, rootId)` says whether a person can open a
 * share root now. Every person of the target's audience must be able to read where it was said,
 * every root and every chat it drew on; otherwise it stays personal. Something only its person may
 * see makes it hidden.
 */
export function audienceDecision(target: Audience, evidence: Evidence, canOpen: (userId: string, rootId: string) => boolean): AudienceDecision {
  if (evidence.personalOnly) return 'hidden';
  if (evidence.said.kind === 'person' || evidence.restricted) return 'personal';
  const said = evidence.said;
  for (const person of target.people) {
    if (said.kind === 'task' && !canOpen(person, said.rootId)) return 'personal';
    if (said.kind === 'chat' && !said.readers.includes(person)) return 'personal';
    for (const root of evidence.roots) if (!canOpen(person, root)) return 'personal';
    for (const readers of evidence.chats) if (!readers.includes(person)) return 'personal';
  }
  return 'pass';
}
