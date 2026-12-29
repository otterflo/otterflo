// How a routine's runs went (contracts/routines.md, "How its runs went"): what a run wrote in a line,
// how many files it changed, what a firing's lanes come to, and what runs cost. The service looks
// the facts up and says who may see them. Framework-free.
import { oneLine } from '../../common/lib/quoted-text.js';
import { clipText } from '../../common/lib/safe-text.js';
import { firstLine } from '../../runs/lib/active-runs.js';
import { isGoingStatus, type RunStatus } from '../../runs/lib/run-types.js';
import { readableText } from '../../search/lib/readable.js';
import { cents } from '../../spend/lib/budget-math.js';
import type { ResultStatus } from './routine-types.js';

/** The most characters of a run's words on a line. */
export const LINE_MAX = 120;

/** Of one run, the files that are counted once it ends (RunChangesService). */
export const FILES_COUNTED = 200;

/**
 * The summary of a run whose agent ended without a word: the runner's own (`finish_summary`,
 * apps/runner/src/coding.rs), "Done.", "Done. Changed /Marketing/plan.md." or "Done. Changed 3 files.".
 */
const SAID_NOTHING = /^Done\.(?: Changed (?:\d+ files|\/(?:(?!\. [A-Z]).)+)\.)?$/;

/**
 * The summary of a run that was stopped: the runner's own too (`stop_summary`,
 * apps/runner/src/segment.rs), or the API's when its runner never answered (RunEventsConsumer).
 */
const STOPPED = /^Stopped(?:\.| before it (?:started|finished)\.| by .+\. The runner didn't confirm the stop|(: ))/;

/** The first line of a run's summary as words, without Markdown's marks. Null when its agent said nothing. */
export function lineOf(summary: string | null, status: RunStatus = 'finished'): string | null {
  const text = summary?.trim();
  if (!text || SAID_NOTHING.test(text) || (status === 'stopped' && STOPPED.test(text))) return null;
  return plainLine(readableText(text, 'markdown')) ?? plainLine(text);
}

/** The first line of why a run failed, or stopped by itself at one of its limits ("Stopped: the run reached its spending limit of $1.00."). */
export function problemOf(run: { status: RunStatus; summary: string | null; error: string | null }): string | null {
  if (run.error) return plainLine(run.error);
  return run.status === 'stopped' && STOPPED.exec(run.summary?.trim() ?? '')?.[1] ? plainLine(run.summary) : null;
}

/** A call's words from the actions log, kept to a line. */
export const wordsOf = (summary: string): string => plainLine(summary) ?? '';

/** Marks that make text read differently from what it holds. */
const TURNING = /[\u202a-\u202e\u2066-\u2069]/g;

/** The first line with words in it, as it reads, at most LINE_MAX characters. */
export function plainLine(text: string | null): string | null {
  const line = firstLine(text, Number.POSITIVE_INFINITY);
  const words = line && oneLine(line).replace(TURNING, '').replace(/\s+/g, ' ').trim();
  return words ? clipText(words, LINE_MAX) : null;
}

/** The lines counted in a file; null when they weren't. */
export interface CountedLines {
  added: number | null;
  removed: number | null;
}

export interface FileCount {
  /** Null when files of theirs changed but how many isn't known. */
  files: number | null;
  added: number | null;
  removed: number | null;
}

/**
 * The files of a run a reader can open (`shown`, chats/lib/chat-work.ts), added up. `counted`: its
 * files were counted after its end; `recent`: it ended a moment ago, so they still may be;
 * `changed`: how many it changed in all.
 */
export function fileCount(shown: readonly CountedLines[], run: { counted: boolean; recent: boolean; changed: number }): FileCount {
  const known = run.counted ? run.changed <= FILES_COUNTED : run.recent;
  if (shown.length && !known) return { files: null, added: null, removed: null };
  return { files: shown.length, added: total(shown.map((file) => file.added)), removed: total(shown.map((file) => file.removed)) };
}

const total = (counts: ReadonlyArray<number | null>) => counts.reduce<number | null>((sum, count) => (count === null ? sum : (sum ?? 0) + count), null);

/** A lane's start and its run, of one firing. */
export interface LaneRun {
  result: ResultStatus;
  runStatus: RunStatus | null;
  finishedAt: Date | null;
}

/** From the one a person has to know of first to the one that went well. */
const WORST_FIRST: readonly RunStatus[] = ['failed', 'waiting_approval', 'running', 'waiting_helpers', 'queued', 'stopped', 'finished'];

/**
 * A firing's lanes as one run: its worst lane's status, and when the last one ended (null while
 * one still goes or waits for its turn). Null when no lane started: all of them were skipped.
 */
export function lanesAsOne(lanes: readonly LaneRun[]): { status: RunStatus; finishedAt: Date | null } | null {
  const each = lanes.flatMap((lane) => (lane.result === 'skipped' ? [] : [{ status: statusOf(lane), finishedAt: lane.finishedAt }]));
  const status = WORST_FIRST.find((candidate) => each.some((lane) => lane.status === candidate));
  if (!status) return null;
  const ends = each.flatMap((lane) => (lane.finishedAt ? [lane.finishedAt.getTime()] : []));
  return { status, finishedAt: ends.length && !each.some((lane) => isGoingStatus(lane.status)) ? new Date(Math.max(...ends)) : null };
}

function statusOf(lane: LaneRun): RunStatus {
  if (lane.result === 'failed_to_start') return 'failed';
  return lane.result === 'started' ? (lane.runStatus ?? 'queued') : 'queued';
}

/** What runs cost together, in cents; null when one of them has no price (`unpriced`). */
export function costOf(sum: { cents: number | null; unpriced: boolean }): number | null {
  return sum.unpriced ? null : cents(sum.cents ?? 0);
}
