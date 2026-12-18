// The end of a failing GitHub Actions job's log, for a wake or "Fix the failing check"
// (contracts/github.md, "Logs of failing checks"): which jobs, and how much of each. Framework-free.
import type { CheckInfo } from './github-provider.js';
import { FAILED_CONCLUSIONS } from './github-types.js';

export const LOG_LIMITS = {
  /** At most this many failing jobs' logs for one wake or fix. */
  jobs: 3,
  /** The last lines of each log. */
  lines: 200,
  /** Bytes of logs in all, shared evenly by the jobs read. */
  bytes: 20_000,
} as const;

// biome-ignore lint/suspicious/noControlCharactersInRegex: color codes start with ESC.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
/** GitHub's timestamp at the start of each log line: `2026-12-17T10:04:05.1234567Z `. */
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/;

/** A log's text without GitHub's timestamps, color codes, byte-order mark or carriage returns. */
export function cleanLog(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(ANSI, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\r/g, '').replace(STAMP, ''))
    .join('\n');
}

/**
 * The last `lines` lines of a log, at most `bytes` bytes (UTF-8), cut at a line; the first line of
 * a log read from its middle (a partial line) is dropped. `truncated`: something was left out.
 */
export function logTail(text: string, limits: { lines: number; bytes: number }, startsMidway = false): { tail: string; truncated: boolean } {
  let all = text.replace(/\n+$/, '').split('\n');
  let truncated = startsMidway;
  if (startsMidway && all.length > 1) all = all.slice(1);
  if (all.length > limits.lines) {
    all = all.slice(-limits.lines);
    truncated = true;
  }
  let size = 0;
  let from = all.length;
  while (from > 0) {
    const next = Buffer.byteLength(all[from - 1]!) + 1;
    if (size + next > limits.bytes) break;
    size += next;
    from -= 1;
  }
  if (from === all.length && all.length) {
    // One line longer than the budget: its end.
    const last = Buffer.from(all[all.length - 1]!);
    return { tail: last.subarray(last.length - limits.bytes).toString('utf8').replace(/^\uFFFD+/, ''), truncated: true };
  }
  if (from > 0) truncated = true;
  return { tail: all.slice(from).join('\n'), truncated };
}

/**
 * The failed checks whose logs can be read: GitHub Actions jobs, failed by FAILED_CONCLUSIONS,
 * each job once, at most LOG_LIMITS.jobs: those named (every failed job when `names` is null).
 * `orAll`: when none of them is a named job, every failed job (a wake for a failed check suite
 * names its app, "GitHub Actions", not its jobs).
 */
export function failedJobs(checks: readonly CheckInfo[], names: readonly string[] | null, orAll = false): CheckInfo[] {
  const failed = checks.filter((check) => check.jobId && check.status === 'completed' && FAILED_CONCLUSIONS.has(check.conclusion ?? ''));
  const named = names ? failed.filter((check) => names.includes(check.name)) : failed;
  const wanted = named.length || !orAll ? named : failed;
  const seen = new Set<string>();
  return wanted
    .filter((check) => {
      if (seen.has(check.jobId!)) return false;
      seen.add(check.jobId!);
      return true;
    })
    .slice(0, LOG_LIMITS.jobs);
}
