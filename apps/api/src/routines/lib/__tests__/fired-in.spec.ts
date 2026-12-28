import { describe, expect, it } from 'vitest';
import type { FiringDto } from '../../dto/routines.dto.js';
import { firedIn, folderOfChange, withoutCause } from '../fired-in.js';

const NOTHING = { status: 'started', summary: '', error: null, changes: null, total: null, payload: null, github: null, plugin: null, results: null };
const firing = (kind: string, more: object = {}) => ({ id: 'f1', trigger: { id: 't1', kind }, ...NOTHING, ...more }) as unknown as FiringDto;
const change = (path: string) => ({ kind: 'file.created', path, by: 'Alex Morgan', at: '2026-01-05T09:00:00.000Z' });
const result = (teamId: string | null, name: string, lane: object | null = null) => ({ id: name, lane, state: 'review', folder: { teamId, name, path: `/${name}` }, taskId: `${name}-1`, error: null });

describe('the team folders a firing tells of', () => {
  const folderOf = folderOfChange([
    { id: 'fin', name: 'Finance' },
    { id: 'mkt', name: 'Marketing' },
  ]);
  const of = (given: FiringDto) => firedIn(given, folderOf, new Map([['FIN-2', 'fin']]));

  it("are its changes', by the folder their path starts with", () => {
    expect(of(firing('event', { changes: [change('/Finance/a.md'), change('/marketing/Projects/Launch/b.md')] }))).toEqual(['fin', 'mkt']);
    // One that is gone, or has another name by now.
    expect(of(firing('event', { changes: [change('/Legal/a.md')] }))).toEqual([null]);
  });

  it("are its pull request's task's, and a kept routine's result's, not its lanes'", () => {
    expect(of(firing('github', { github: { taskId: 'FIN-2' } }))).toEqual(['fin']);
    expect(of(firing('github', { github: { taskId: 'OLD-7' } }))).toEqual([null]);
    expect(of(firing('schedule', { results: [result('fin', 'Finance')] }))).toEqual(['fin']);
    expect(of(firing('schedule', { results: [result('fin', 'Finance', { id: 'ln_1', name: 'Books' })] }))).toEqual([]);
  });

  it('are none for a slot, a webhook and "Run now"', () => {
    for (const kind of ['schedule', 'webhook', 'manual']) expect(of(firing(kind))).toEqual([]);
  });
});

describe("a firing for someone who can't open its folder", () => {
  const opens = (teamId: string) => teamId === 'mkt';

  it('keeps when and how it went, and nothing of what fired it', () => {
    const [text, comment] = [{ contentType: 'text/plain', bytes: 2, truncated: false, text: 'Hi' }, { github: { taskId: 'FIN-2' }, summary: 'Comment on acme/ledger#7 (FIN-2)' }];
    expect(withoutCause(firing('event', { summary: '2 changes in /Finance', changes: [change('/Finance/a.md')], total: 2 }), opens)).toEqual(firing('event', { summary: 'Changes' }));
    expect(withoutCause(firing('github', { ...comment, payload: text }), opens)).toEqual(firing('github', { summary: 'GitHub' }));
    expect(withoutCause(firing('plugin', { summary: 'Email at billing@acme.example', plugin: { total: 1 } }), opens)).toEqual(firing('plugin', { summary: 'Plugin' }));
    // None of these names a folder; a webhook's body is its owner's.
    for (const [kind, summary] of [['schedule', 'Schedule, Monday 5 January 09:00 (UTC)'], ['webhook', 'Webhook, 2 KB'], ['manual', 'Run now by Alex Morgan']] as const) {
      expect(withoutCause(firing(kind, { summary, payload: text }), opens)).toEqual(firing(kind, { summary, payload: text }));
    }
  });

  it("doesn't say why it didn't start, which can name the folder", () => {
    expect(withoutCause(firing('schedule', { status: 'skipped', error: 'Alex Morgan can no longer open /Finance.' }), opens).error).toBeNull();
  });

  it('keeps how each result went, with the folder and task of those they can open', () => {
    const [there, here, gone] = withoutCause(firing('schedule', { results: [result('fin', 'Finance'), result('mkt', 'Marketing'), result(null, 'Legal')] }), opens).results!;
    expect(there).toEqual({ ...result('fin', 'Finance'), folder: null, taskId: null });
    expect(here).toEqual(result('mkt', 'Marketing'));
    expect(gone).toEqual({ ...result(null, 'Legal'), folder: null, taskId: null });
  });
});
