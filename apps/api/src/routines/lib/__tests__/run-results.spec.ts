import { describe, expect, it } from 'vitest';
import { type CountedLines, costOf, fileCount, type LaneRun, lanesAsOne, lineOf, problemOf } from '../run-results.js';

describe('what a run wrote, in a line', () => {
  it('is the first line of its summary, as words', () => {
    expect(lineOf('12 new bugs this week, 3 of them urgent.')).toBe('12 new bugs this week, 3 of them urgent.');
    expect(lineOf('**12 new bugs**, see [the list](/Product/bugs.md) and `BUG-4`.')).toBe('12 new bugs, see the list and BUG-4.');
    expect(lineOf('## Weekly bug digest')).toBe('Weekly bug digest');
    expect(lineOf('\n\n  First.\nSecond.')).toBe('First.');
  });

  it('has at most 120 characters, and never half of one', () => {
    const line = lineOf('a'.repeat(300))!;
    expect(line).toHaveLength(120);
    expect(line.endsWith('…')).toBe(true);
    expect(lineOf('🦦'.repeat(300))).toBe(`${'🦦'.repeat(119)}…`);
  });

  it('keeps to one line, with no control characters and nothing that turns the text around', () => {
    expect(lineOf('One\u2028two\u0007 three \u202efour')).toBe('One two three four');
  });

  it('is null when the agent said nothing: the runner wrote those summaries itself', () => {
    for (const summary of [null, '', '  ', 'Done.', 'Done. Changed /Marketing/plan.md.', 'Done. Changed /Marketing/Q4 v1.2.md.', 'Done. Changed 3 files.']) {
      expect(lineOf(summary)).toBeNull();
    }
  });

  it('keeps what an agent says after "Done.", and what the runner says went wrong', () => {
    expect(lineOf('Done. The digest is in #product.')).toBe('Done. The digest is in #product.');
    expect(lineOf('Done. Changed 3 files. Not saved, because someone else changed it during the run: /a.md.')).toBe(
      'Done. Changed 3 files. Not saved, because someone else changed it during the run: /a.md.',
    );
    expect(lineOf('Done. Changed /b.md. Not saved: /a.md (it is too large).')).toBe('Done. Changed /b.md. Not saved: /a.md (it is too large).');
  });

  it('keeps a summary that is all marks as it is', () => {
    expect(lineOf('``` {"open": 12} ```')).toBe('``` {"open": 12} ```');
  });

  it('says why a run failed the same way', () => {
    const failed = (error: string | null) => problemOf({ status: 'failed', summary: null, error });
    expect(failed('The model provider answered 529.\nTry again.')).toBe('The model provider answered 529.');
    expect(failed(null)).toBeNull();
    expect(failed('x'.repeat(500))).toHaveLength(120);
    expect(problemOf({ status: 'finished', summary: 'Twelve bugs.', error: null })).toBeNull();
  });

  it('takes nothing the runner says of a run that was stopped for its agent’s words, and gives the limit it reached as why', () => {
    const stopped = (summary: string) => [lineOf(summary, 'stopped'), problemOf({ status: 'stopped', summary, error: null })];
    const limit = 'Stopped: the run reached its spending limit of $1.00.';
    expect(stopped(limit)).toEqual([null, limit]);
    expect(stopped('Stopped: the run reached its time limit of 60 minutes. Not saved: /a.md (it is too large).')[1]).toBe('Stopped: the run reached its time limit of 60 minutes. Not saved: /a.md (it is too large).');
    // Someone stopped it: that is its status.
    for (const summary of ['Stopped.', 'Stopped before it started.', 'Stopped before it finished.', "Stopped by Casey Reed. The runner didn't confirm the stop, so the run ended here."]) {
      expect(stopped(summary)).toEqual([null, null]);
    }
    // Stopped as its agent finished: those are its agent's words.
    expect(stopped('Twelve bugs.')).toEqual(['Twelve bugs.', null]);
    expect(stopped('Stopped the two old campaigns.')).toEqual(['Stopped the two old campaigns.', null]);
    // Its agent's words when it finished, whatever they start with.
    expect(lineOf('Stopped: the spring campaign.')).toBe('Stopped: the spring campaign.');
  });
});

describe('the files a run changed', () => {
  const file = (added: number | null, removed: number | null): CountedLines => ({ added, removed });

  it('adds up the files a reader can open', () => {
    expect(fileCount([file(3, 1), file(4, 0), file(null, null)], { counted: true, recent: false, changed: 3 })).toEqual({ files: 3, added: 7, removed: 1 });
    expect(fileCount([], { counted: true, recent: false, changed: 2 })).toEqual({ files: 0, added: null, removed: null });
  });

  it('knows no lines when none was counted', () => {
    expect(fileCount([file(null, null)], { counted: true, recent: false, changed: 1 })).toEqual({ files: 1, added: null, removed: null });
  });

  it('counts the paths while the run’s files are still to be counted, and says it doesn’t know when they never were', () => {
    const paths = [file(null, null), file(null, null)];
    expect(fileCount(paths, { counted: false, recent: true, changed: 2 })).toEqual({ files: 2, added: null, removed: null });
    expect(fileCount(paths, { counted: false, recent: false, changed: 2 })).toEqual({ files: null, added: null, removed: null });
    // Nothing of it is theirs to open: they learn nothing of it.
    expect(fileCount([], { counted: false, recent: false, changed: 2 })).toEqual({ files: 0, added: null, removed: null });
  });

  it('gives no number for a run that changed more files than are counted', () => {
    expect(fileCount([file(1, 1)], { counted: true, recent: false, changed: 201 })).toEqual({ files: null, added: null, removed: null });
    expect(fileCount([], { counted: true, recent: false, changed: 201 })).toEqual({ files: 0, added: null, removed: null });
  });
});

describe('a firing with lanes as one run', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 22, 9, minute));
  const lane = (runStatus: LaneRun['runStatus'], minute: number | null = null, result: LaneRun['result'] = 'started'): LaneRun => ({ result, runStatus, finishedAt: minute === null ? null : at(minute) });

  it('is as its worst lane, and ended when the last one did', () => {
    expect(lanesAsOne([lane('finished', 5), lane('finished', 9), lane('finished', 7)])).toEqual({ status: 'finished', finishedAt: at(9) });
    expect(lanesAsOne([lane('finished', 5), lane('stopped', 6)])).toEqual({ status: 'stopped', finishedAt: at(6) });
    expect(lanesAsOne([lane('finished', 5), lane('failed', 6), lane('stopped', 9)])).toEqual({ status: 'failed', finishedAt: at(9) });
  });

  it('has no end while a lane still goes or waits for its turn', () => {
    expect(lanesAsOne([lane('finished', 5), lane('running')])).toEqual({ status: 'running', finishedAt: null });
    expect(lanesAsOne([lane('running'), lane('waiting_approval')])).toEqual({ status: 'waiting_approval', finishedAt: null });
    expect(lanesAsOne([lane('finished', 5), lane(null, null, 'queued')])).toEqual({ status: 'queued', finishedAt: null });
    expect(lanesAsOne([lane('failed', 5), lane(null, null, 'starting')])).toEqual({ status: 'failed', finishedAt: null });
  });

  it('counts a lane that failed to start as failed, and a skipped one not at all', () => {
    expect(lanesAsOne([lane('finished', 5), lane(null, null, 'failed_to_start'), lane(null, null, 'skipped')])).toEqual({ status: 'failed', finishedAt: at(5) });
    expect(lanesAsOne([lane(null, null, 'skipped')])).toBeNull();
  });
});

describe('what runs cost', () => {
  it('is the sum in cents, without float noise', () => {
    expect(costOf({ cents: 0.1 + 0.2, unpriced: false })).toBe(0.3);
    expect(costOf({ cents: null, unpriced: false })).toBe(0);
  });

  it('is unknown when one of them has no price', () => {
    expect(costOf({ cents: 12, unpriced: true })).toBeNull();
  });
});
