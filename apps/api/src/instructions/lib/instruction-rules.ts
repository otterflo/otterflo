// Agent instructions (contracts/agents-anywhere.md, "Instructions"): the three layers' limits,
// applying a change (the whole text, or patches that must each match exactly once), the diff a
// request shows, and how long a request waits. Framework-free.

export const SCOPES = ['personal', 'team', 'workspace'] as const;
export type InstructionScope = (typeof SCOPES)[number];
/** The layers Otterflo stores; a team's is its folder's own AGENTS.md. */
export const STORED_SCOPES = ['workspace', 'personal'] as const;
export type StoredScope = (typeof STORED_SCOPES)[number];

/** Each layer's limit, in characters (the workspace's and the person's are their AGENTS.md sections). */
export const LIMITS: Record<InstructionScope, number> = { workspace: 8_000, personal: 4_000, team: 16_000 };
export const MAX_REASON = 300;
export const MAX_PATCHES = 20;
/** A request waits this long for an owner or admin, then expires. */
export const REQUEST_DAYS = 7;

export const isScope = (value: unknown): value is InstructionScope => typeof value === 'string' && (SCOPES as readonly string[]).includes(value);

/** What a change says: the whole new text, or replacements. */
export type InstructionChange = { content: string } | { patch: Array<{ find: string; replace: string }> };

/** Who a layer is, in a sentence: "the workspace's instructions", "the Marketing team's instructions". */
export function layerName(scope: InstructionScope, team?: string | null): string {
  if (scope === 'workspace') return "the workspace's instructions";
  if (scope === 'team') return `the ${team ?? ''} team's instructions`.replace('  ', ' ');
  return 'your own instructions';
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** How many times `find` is in `text`, not overlapping. */
export function occurrences(text: string, find: string): number {
  if (!find) return 0;
  let count = 0;
  for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + find.length)) count++;
  return count;
}

export class ChangeError extends Error {}

/**
 * The text a change makes of `current`. Patches apply in order, each to the text the ones before
 * it left, and each `find` must be there exactly once. Throws ChangeError, in words for an agent.
 */
export function applyChange(current: string, change: InstructionChange, name: string): string {
  if ('content' in change) return change.content;
  if (!change.patch.length) throw new ChangeError('Send at least one patch: { find, replace }.');
  let text = current;
  for (const { find, replace } of change.patch) {
    const found = occurrences(text, find);
    if (found !== 1) {
      const quoted = find.length > 60 ? `${find.slice(0, 57)}…` : find;
      throw new ChangeError(
        `"${quoted}" is in ${name} ${found === 0 ? 'nowhere' : `${found} times`}; a find must match exactly once. Read them with get_instructions, then send a find that does.`,
      );
    }
    text = text.replace(find, () => replace);
  }
  return text;
}

/** Why a text can't be a layer, or null. */
export function limitProblem(scope: InstructionScope, text: string, name: string): string | null {
  const limit = LIMITS[scope];
  if (text.includes('\0')) return `${capitalized(name)} can't contain a NUL character.`;
  if (text.length <= limit) return null;
  return `${capitalized(name)} can be at most ${limit.toLocaleString('en-US')} characters; this would make them ${text.length.toLocaleString('en-US')}.`;
}

/** The message for a `baseVersion` that isn't the layer's version now. */
export function staleMessage(name: string, baseVersion: number, version: number): string {
  return `${capitalized(name)} changed since version ${baseVersion}: they are at version ${version} now. Read them again with get_instructions, then change them.`;
}

const MAX_DIFF_LINES = 1_500;
const CONTEXT = 2;

/**
 * What a change does, as lines: `- ` removed, `+ ` added, `  ` kept around a change, `…` for
 * kept lines left out. Texts too long to compare show as all removed, then all added.
 */
export function diffLines(before: string, after: string): string {
  const a = before ? before.replace(/\n$/, '').split('\n') : [];
  const b = after ? after.replace(/\n$/, '').split('\n') : [];
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) return [...a.map((line) => `- ${line}`), ...b.map((line) => `+ ${line}`)].join('\n');
  // The longest common subsequence, from the end.
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const ops: Array<{ kind: ' ' | '-' | '+'; line: string }> = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      ops.push({ kind: ' ', line: a[i]! });
      i++;
      j++;
    } else if (i < a.length && (j >= b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      // What goes comes before what replaces it.
      ops.push({ kind: '-', line: a[i++]! });
    } else {
      ops.push({ kind: '+', line: b[j++]! });
    }
  }
  // Kept lines show only near a change.
  const near = ops.map((op, at) => op.kind !== ' ' || ops.slice(Math.max(0, at - CONTEXT), at + CONTEXT + 1).some((other) => other.kind !== ' '));
  const out: string[] = [];
  ops.forEach((op, at) => {
    if (near[at]) out.push(`${op.kind} ${op.line}`);
    else if (out.at(-1) !== '…') out.push('…');
  });
  return out.join('\n');
}

/** A request's status as people see it: a pending one past its time has expired. */
export function shownStatus(status: string, expiresAt: Date | string): 'pending' | 'approved' | 'denied' | 'expired' {
  if (status === 'pending' || status === 'deciding') return new Date(expiresAt).getTime() <= Date.now() ? 'expired' : 'pending';
  return status as 'approved' | 'denied' | 'expired';
}
