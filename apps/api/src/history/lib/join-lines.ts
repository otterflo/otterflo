// How lines of the activity log become the changes History lists (contracts/product-api.md,
// "History", "One change"). An app saves a file while someone types, and each save is a line: those
// that follow each other, by the same hand, are one change. Framework-free.
import type { ChangeEvent, ChangeKind } from '../../files-home/lib/changes.js';

/** Two saves at most this far apart can be one change. */
export const JOIN_WITHIN_MS = 30 * 60_000;

/** One change: its newest and its oldest line, the same one when it has only one. */
export interface JoinedLines {
  newest: ChangeEvent;
  oldest: ChangeEvent;
}

/**
 * Whether a save goes on with the change the line before it (of the same thing) belongs to: the
 * same person, agent, run and device, in the same share root, at most 30 minutes apart. A rename, a
 * move, a delete and a restore are always a change of their own.
 */
export function joins(newer: ChangeEvent, older: ChangeEvent): boolean {
  return (
    newer.kind === 'update' &&
    (older.kind === 'update' || older.kind === 'create') &&
    newer.rootId === older.rootId &&
    newer.by.userId === older.by.userId &&
    (newer.by.agent?.id ?? null) === (older.by.agent?.id ?? null) &&
    newer.by.runId === older.by.runId &&
    newer.by.device === older.by.device &&
    // Either way: a clock that was set back doesn't tie a save to one from hours before.
    Math.abs(Date.parse(newer.at) - Date.parse(older.at)) <= JOIN_WITHIN_MS
  );
}

/** Lines of the log, newest first, as changes, in the order of their newest lines. */
export function joinLines(lines: readonly ChangeEvent[]): JoinedLines[] {
  const changes: JoinedLines[] = [];
  const last = new Map<string, JoinedLines>();
  for (const line of lines) {
    const above = last.get(line.nodeId);
    if (above && joins(above.oldest, line)) {
      above.oldest = line;
      continue;
    }
    const change = { newest: line, oldest: line };
    last.set(line.nodeId, change);
    changes.push(change);
  }
  return changes;
}

/** What happened: a file made and then saved again was made. */
export const kindOf = ({ newest, oldest }: JoinedLines): ChangeKind => (oldest.kind === 'create' ? 'create' : newest.kind);

/** When it began. Never after its end, whatever the clock did in between. */
export const startedAt = ({ newest, oldest }: JoinedLines): string => (Date.parse(oldest.at) <= Date.parse(newest.at) ? oldest.at : newest.at);

/**
 * The versions a change went from and to: both null when it saved none (a folder, a rename, a move,
 * a delete), `from` null when it made the file. Bringing a deleted file back saves nothing either,
 * so both are the version it came back with; putting an older version back saves a new one. The
 * line before it tells the two apart: both are written as `restore`.
 */
export function versionsOf(change: JoinedLines, before: ChangeEvent | null): { fromVersion: number | null; version: number | null } {
  const { newest, oldest } = change;
  const saved = newest.nodeKind === 'file' && (newest.kind === 'create' || newest.kind === 'update' || newest.kind === 'restore');
  if (!saved || newest.version === null) return { fromVersion: null, version: null };
  if (newest.kind === 'restore' && before?.kind === 'delete') return { fromVersion: newest.version, version: newest.version };
  const from = oldest.kind === 'create' || oldest.version === null || oldest.version < 2 ? null : oldest.version - 1;
  return { fromVersion: from, version: newest.version };
}
