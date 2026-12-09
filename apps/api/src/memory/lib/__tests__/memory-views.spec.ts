import { describe, expect, it } from 'vitest';
import { changedByDateOrNumber, limitsOf, memoryUrl, noteWhere, sourceTitle, within } from '../memory-views.js';

describe('memory views', () => {
  it('links a memory in the Guide', () => {
    expect(memoryUrl('https://app.otterflo.com/', 'acme', 'm_7q2x9k4d1w')).toBe('https://app.otterflo.com/w/acme/guide#memory-m_7q2x9k4d1w');
  });

  it("gives the workspace's file fewer current facts", () => {
    expect(limitsOf('workspace')).toEqual({ facts: 100, past: 300, bytes: 65536 });
    expect(limitsOf('team')).toEqual({ facts: 150, past: 300, bytes: 65536 });
  });

  it('titles sources as the Guide shows them', () => {
    expect(sourceTitle('chat', { title: 'Launch timing' })).toBe('Launch timing');
    expect(sourceTitle('chat', { title: null })).toBe('New chat');
    expect(sourceTitle('run', { agentName: 'Claude Code', taskId: 'FERN-2' })).toBe("Claude Code's run on FERN-2");
    expect(sourceTitle('run', { agentName: 'Otterflo' })).toBe("Otterflo's run");
    expect(sourceTitle('task', { taskId: 'FERN-8' })).toBe('FERN-8');
    expect(sourceTitle('comment', { author: 'Dana Brooks', taskId: 'FERN-8' })).toBe("Dana Brooks's comment on FERN-8");
    expect(sourceTitle('file', { name: 'Launch plan.md' })).toBe('Launch plan.md');
    expect(sourceTitle('person', { name: 'Sam Taylor' })).toBe('Added by Sam Taylor');
    expect(sourceTitle('person', {})).toBe('Added by a former member');
  });

  it('names where a note went', () => {
    const names = { team: 'Fernway', project: 'Spring launch', workspace: 'Acme Studio' };
    expect(noteWhere('personal', names)).toBe('you');
    expect(noteWhere('project', names)).toBe('Spring launch');
    expect(noteWhere('team', names)).toBe('Fernway');
    expect(noteWhere('workspace', names)).toBe('Acme Studio');
  });

  it('counts days for Undo and Restore', () => {
    const now = new Date('2026-12-08T12:00:00Z');
    expect(within('2026-12-02T12:00:00Z', 7, now)).toBe(true);
    expect(within('2026-11-30T12:00:00Z', 7, now)).toBe(false);
    expect(within(null, 7, now)).toBe(false);
  });

  it('tells an edit by a date or a number from one in other words', () => {
    expect(changedByDateOrNumber('Launch day is December 15, 2026.', 'Launch day is December 29, 2026.')).toBe(true);
    expect(changedByDateOrNumber('Launch day is December 15, 2026.', 'Launch day is January 5, 2027.')).toBe(true);
    expect(changedByDateOrNumber('Trail costs $4.99 a month.', 'Trail costs $5.99 a month.')).toBe(true);
    expect(changedByDateOrNumber('Dana reviews on Fridays.', 'Dana Brooks reviews on Fridays.')).toBe(false);
    expect(changedByDateOrNumber('Same words.', 'Same words.')).toBe(false);
  });
});
