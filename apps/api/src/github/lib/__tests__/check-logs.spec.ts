import { describe, expect, it } from 'vitest';
import { cleanLog, failedJobs, LOG_LIMITS, logTail } from '../check-logs.js';
import type { CheckInfo } from '../github-provider.js';

const job = (name: string, jobId: string | null, conclusion: string | null, status = 'completed'): CheckInfo => ({ name, status, conclusion, url: null, jobId });

describe("the end of a failing job's log", () => {
  it("takes out GitHub's timestamps, color codes, a byte-order mark and carriage returns", () => {
    const raw = '﻿2026-12-17T10:04:05.1234567Z \u001b[31mError:\u001b[0m boom\r\n2026-12-17T10:04:06Z ##[error]Process completed with exit code 1.\r\n';
    expect(cleanLog(raw)).toBe('Error: boom\n##[error]Process completed with exit code 1.\n');
  });

  it('keeps the last lines within the byte budget, cut at a line, and says when it left some out', () => {
    const lines = Array.from({ length: 500 }, (_, index) => `line ${index}`).join('\n');
    const tail = logTail(lines, { lines: 200, bytes: 20_000 });
    expect(tail.truncated).toBe(true);
    expect(tail.tail.split('\n')).toHaveLength(200);
    expect(tail.tail.startsWith('line 300\n')).toBe(true);
    const small = logTail(lines, { lines: 200, bytes: 30 });
    expect(Buffer.byteLength(small.tail)).toBeLessThanOrEqual(30);
    expect(small.tail.endsWith('line 499')).toBe(true);
    expect(logTail('a\nb\n', { lines: 200, bytes: 100 })).toEqual({ tail: 'a\nb', truncated: false });
  });

  it("drops the partial first line of a log read from its middle, and keeps the end of one line longer than the budget", () => {
    expect(logTail('ial line\nwhole line\nlast', { lines: 200, bytes: 1000 }, true)).toEqual({ tail: 'whole line\nlast', truncated: true });
    expect(logTail('x'.repeat(50), { lines: 200, bytes: 10 })).toEqual({ tail: 'x'.repeat(10), truncated: true });
  });

  it('reads failed Actions jobs only, each once, the named ones, at most three', () => {
    const checks = [
      job('tests', '11', 'failure'),
      job('lint', '12', 'success'),
      job('build', '13', 'startup_failure'),
      job('ci/jenkins', null, 'failure'),
      job('superseded', '14', 'cancelled'),
      job('e2e', '15', 'timed_out'),
      job('e2e again', '15', 'timed_out'),
      job('deploy', '16', 'failure'),
      job('running', '17', null, 'in_progress'),
    ];
    expect(failedJobs(checks, ['tests']).map((check) => check.name)).toEqual(['tests']);
    expect(failedJobs(checks, null).map((check) => check.name)).toEqual(['tests', 'build', 'e2e']);
    expect(failedJobs(checks, null)).toHaveLength(LOG_LIMITS.jobs);
    // A check that isn't a job (a commit status) has no log; with `orAll`, the failed jobs instead.
    expect(failedJobs(checks, ['ci/jenkins'])).toEqual([]);
    expect(failedJobs(checks, ['GitHub Actions'], true).map((check) => check.name)).toEqual(['tests', 'build', 'e2e']);
  });
});
