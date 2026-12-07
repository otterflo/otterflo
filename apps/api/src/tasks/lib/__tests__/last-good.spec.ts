import { describe, expect, it } from 'vitest';
import { lastGoodFrom, showTask } from '../last-good.js';
import { parseTaskFile } from '../task-file.js';

const NAME = 'MKT-12 Draft launch emails.md';
const good = parseTaskFile('---\nid: MKT-12\ntitle: Draft launch emails\nstatus: in_progress\nlabels: [email]\n---\n', NAME);

describe('showTask', () => {
  it('shows a version that reads cleanly as it is, and makes it the last good read', () => {
    const { view, lastGood } = showTask(good, 4, null);
    expect(view).toMatchObject({ title: 'Draft launch emails', status: 'in_progress', unreadFields: [], lastGoodVersion: 4 });
    expect(lastGood).toEqual({ version: 4, fields: expect.objectContaining({ id: 'MKT-12', status: 'in_progress', labels: ['email'] }) });
  });

  it('shows each field it cannot read from the last good read, and keeps that read', () => {
    const last = showTask(good, 4, null).lastGood;
    const broken = parseTaskFile('---\nid: MKT-12\ntitle Draft v2\nstatus: doing!\npriority: high\n---\n', NAME);
    const { view, lastGood } = showTask(broken, 5, last);
    expect(view).toMatchObject({ title: 'Draft launch emails', status: 'in_progress', priority: 'high', unreadFields: ['status', 'title'], lastGoodVersion: 4 });
    expect(lastGood).toBe(last);
  });

  it('shows a file that never read cleanly with what it can read, and nulls', () => {
    const { view, lastGood } = showTask(parseTaskFile('---\ntitle: Notes\nstatus: whenever\n---\n', 'Notes.md'), 1, null);
    expect(view).toMatchObject({ id: null, title: 'Notes', status: null, unreadFields: [], lastGoodVersion: null });
    expect(lastGood).toBeNull();
  });

  it('never shows a recovered value from the last good read: it reads', () => {
    const last = showTask(good, 4, null).lastGood;
    const recovered = parseTaskFile('---\nid: MKT-12\ntitle: Fix: login\nstatus: done\ndue: soon\n---\n', NAME);
    expect(showTask(recovered, 5, last).view).toMatchObject({ title: 'Fix: login', status: 'done', due: null, unreadFields: ['due'] });
  });
});

describe('lastGoodFrom', () => {
  it('reads what the database holds, and nothing that is not there', () => {
    expect(lastGoodFrom(null, null)).toBeNull();
    expect(lastGoodFrom({ id: 'MKT-1' }, null)).toBeNull();
    expect(lastGoodFrom({ id: 'MKT-1', title: 'A', labels: ['x', 3], status: 7 }, 2)).toEqual({
      version: 2,
      fields: { id: 'MKT-1', title: 'A', status: null, priority: null, assignee: null, reviewer: null, startedBy: null, labels: ['x'], due: null, design: null, parent: null, rank: null },
    });
  });
});
