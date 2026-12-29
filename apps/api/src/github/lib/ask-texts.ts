// What "Ask Otterflo to fix" says in a conversation, as the message of the person who pressed it
// (contracts/pull-request-review.md, "Asking Otterflo"; contracts/git-changes.md, "Conflicts: Ask
// Otterflo to fix"). Framework-free.

/** A pull request's conflicts; `files` when they are known. */
export function conflictsAsk(base: string, branch: string, files: readonly string[]): string {
  return `Merge ${base} into ${branch}, fix the conflicts${files.length ? ` in ${files.join(', ')}` : ''}, and push.`;
}

/** A failed check. */
export function checkAsk(name: string, number: number | string): string {
  return `Fix the failing check "${name}" on #${number} and push.`;
}

/** A turn's undo that met later changes. `title` is the turn's, in its agent's words; empty when it has none. */
export function undoAsk(title: string, repo: string): string {
  return `Undo the changes from "${title || 'this turn'}" in ${repo}, keeping what came after them, and push.`;
}

/** Between an ask and what Otterflo knows about it (`askInstruction`). */
export const KNOWN_BELOW = '\n\nWhat Otterflo knows about it is below.';

/**
 * Those asks as SQL `LIKE` patterns, by the same words, with what Otterflo knows about them and
 * without: whether a message is one, and not what its person typed.
 */
export const ASK_PATTERNS: readonly string[] = [conflictsAsk('%', '%', []), conflictsAsk('%', '%', ['%']), checkAsk('%', '%'), undoAsk('%', '%')].flatMap((ask) => [ask, `${ask}${KNOWN_BELOW}%`]);
