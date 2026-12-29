import { describe, expect, it } from 'vitest';
import type { FiringDto } from '../../dto/routines.dto.js';
import type { FiringChange } from '../routine-types.js';
import { firedIn, folderOfChange, withoutCause } from '../fired-in.js';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 14, 9, minute));
const change = (path: string, rootId?: string): FiringChange => ({ kind: 'file.created', path, ...(rootId ? { rootId } : {}), by: 'Alex Morgan', at: at(0).toISOString() });
const team = (id: string, name: string) => ({ id, name, rootId: `root-${id}` });
const NOTHING = { status: 'started', summary: '', error: null, changes: null, total: null, payload: null, github: null, plugin: null, results: null };
const firing = (kind: string, more: object = {}) => ({ id: 'f1', trigger: { id: 't1', kind }, ...NOTHING, ...more }) as unknown as FiringDto;
const result = (teamId: string | null, name: string, lane: object | null = null) => ({ id: name, lane, state: 'review', folder: { teamId, name, path: `/${name}` }, taskId: `${name}-1`, error: null });

describe('the folders a firing belongs to', () => {
  const folderOf = folderOfChange([team('fin', 'Finance'), team('mkt', 'Marketing'), team('sup', 'Support')]);
  const tasks = new Map([['FIN-2', 'fin']]);
  const nothing = { github: null, results: null };

  it('is the one its next move left, or the one the routine is in now', () => {
    const moves = [{ at: at(10), from: 'fin' }, { at: at(20), from: 'sup' }];
    const then = (minute: number) => firedIn({ createdAt: at(minute), changes: null }, nothing, 'mkt', moves, folderOf, tasks);
    expect([then(5), then(15), then(25)]).toEqual([['fin'], ['sup'], ['mkt']]);
    expect(firedIn({ createdAt: at(5), changes: null }, nothing, 'mkt', [], folderOf, tasks)).toEqual(['mkt']);
  });

  it('are those of the changes that fired it too, whatever the folder is called by now', () => {
    const of = (...changes: FiringChange[]) => firedIn({ createdAt: at(25), changes }, nothing, 'mkt', [], folderOf, tasks);
    expect(of(change('/Finance/a.md', 'root-fin'), change('/Marketing/b.md', 'root-mkt'))).toEqual(['mkt', 'fin']);
    expect(of(change('/Billing/a.md', 'root-fin'))).toEqual(['mkt', 'fin']);
    // A folder that is gone is nobody's.
    expect(of(change('/Legal/a.md', 'root-leg'))).toEqual(['mkt', 'root-leg']);
  });

  it('go by the paths of changes from before their folder was kept with them', () => {
    const of = (path: string) => firedIn({ createdAt: at(25), changes: [change(path)] }, nothing, 'mkt', [], folderOf, tasks);
    expect([of('/Finance/a.md'), of('/finance/Projects/Launch/a.md')]).toEqual([['mkt', 'fin'], ['mkt', 'fin']]);
    // One that is gone, or has another name by now.
    expect(of('/Billing/a.md')).toEqual(['mkt', null]);
  });

  it("are its pull request's task's and a kept routine's result's, which tell of a move from before moves were on record", () => {
    const of = (kind: string, more: object) => firedIn({ createdAt: at(25), changes: null }, firing(kind, more), 'mkt', [], folderOf, tasks);
    expect(of('github', { github: { taskId: 'FIN-2' } })).toEqual(['mkt', 'fin']);
    expect(of('github', { github: { taskId: 'OLD-7' } })).toEqual(['mkt', null]);
    expect(of('schedule', { results: [result('fin', 'Finance')] })).toEqual(['mkt', 'fin']);
    // A lane's folder is in the routine itself.
    expect(of('schedule', { results: [result('fin', 'Finance', { id: 'ln_1', name: 'Books' })] })).toEqual(['mkt']);
    for (const kind of ['schedule', 'webhook', 'manual']) expect(of(kind, {})).toEqual(['mkt']);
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
    for (const [kind, summary] of [['schedule', 'Schedule, Monday 14 December 09:00 (UTC)'], ['webhook', 'Webhook, 2 KB'], ['manual', 'Run now by Alex Morgan']] as const) {
      expect(withoutCause(firing(kind, { summary, payload: text }), opens)).toEqual(firing(kind, { summary, payload: text }));
    }
  });

  it("doesn't say why it didn't start, which can name the folder, only that its chat was busy", () => {
    const skipped = (error: string) => withoutCause(firing('schedule', { status: 'skipped', error }), opens).error;
    expect(skipped('Alex Morgan can no longer open /Finance.')).toBeNull();
    expect(skipped('Its chat was busy')).toBe('Its chat was busy');
  });

  it('keeps how each result went, with the folder and task of those they can open', () => {
    const [there, here, gone] = withoutCause(firing('schedule', { results: [result('fin', 'Finance'), result('mkt', 'Marketing'), result(null, 'Legal')] }), opens).results!;
    expect(there).toEqual({ ...result('fin', 'Finance'), folder: null, taskId: null });
    expect(here).toEqual(result('mkt', 'Marketing'));
    expect(gone).toEqual({ ...result(null, 'Legal'), folder: null, taskId: null });
  });
});
