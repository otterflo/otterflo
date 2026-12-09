import { describe, expect, it } from 'vitest';
import { indexedFile, isBinaryMediaType, readsContent } from '../files.js';
import { readerScope, resultKindOf, ScopeError } from '../scope.js';

const GENERAL = '00000000-0000-4000-8000-000000000001';
const FINANCE = '00000000-0000-4000-8000-000000000002';
const CHAT = '00000000-0000-4000-8000-0000000000c1';
const member = { all: false, roots: new Set([GENERAL]) };
const admin = { all: true, roots: new Set<string>() };

describe('who finds what', () => {
  it('gives a person their folders, every kind, and the chats they read', () => {
    expect(readerScope({ userId: 'u', access: member })).toEqual({
      userId: 'u',
      all: false,
      roots: [GENERAL],
      documentKinds: ['file', 'task', 'comment', 'run', 'chat', 'message'],
      chats: { kind: 'all' },
    });
    expect(readerScope({ userId: 'u', access: admin, kinds: ['chat'] })).toMatchObject({ all: true, documentKinds: ['chat', 'message'] });
  });

  it('narrows to a team folder the person opens, without chats', () => {
    expect(readerScope({ userId: 'u', access: admin, team: { rootId: FINANCE, name: 'Finance' } })).toMatchObject({
      all: false,
      roots: [FINANCE],
      documentKinds: ['file', 'task', 'comment', 'run'],
      chats: { kind: 'none' },
    });
    // A team folder they can't open fails closed: an error, never the folder.
    expect(() => readerScope({ userId: 'u', access: member, team: { rootId: FINANCE, name: 'Finance' } })).toThrow(ScopeError);
    // Only chats, in a team: nothing at all.
    expect(readerScope({ userId: 'u', access: member, kinds: ['chat'], team: { rootId: GENERAL, name: 'General' } }).documentKinds).toEqual([]);
  });

  it("keeps a task run to its team's folder, with no chats", () => {
    const run = { kind: 'task' as const, rootId: GENERAL, teamName: 'General' };
    expect(readerScope({ userId: 'u', access: admin, run })).toMatchObject({ all: false, roots: [GENERAL], chats: { kind: 'none' } });
    expect(readerScope({ userId: 'u', access: admin, run }).documentKinds).not.toContain('message');
    // Another team, or a folder its person can no longer open: refused.
    expect(() => readerScope({ userId: 'u', access: admin, run, team: { rootId: FINANCE, name: 'Finance' } })).toThrow(/General team only/);
    expect(() => readerScope({ userId: 'u', access: member, run: { kind: 'task', rootId: FINANCE, teamName: 'Finance' } })).toThrow(/can no longer reach/);
  });

  it("keeps a chat run's chats to its own chat, as its person reads it", () => {
    expect(readerScope({ userId: 'u', access: member, run: { kind: 'chat', chatId: CHAT } })).toMatchObject({
      roots: [GENERAL],
      chats: { kind: 'one', chatId: CHAT },
      documentKinds: ['file', 'task', 'comment', 'run', 'chat', 'message'],
    });
    expect(readerScope({ userId: 'u', access: member, run: { kind: 'chat', chatId: null } }).documentKinds).toEqual(['file', 'task', 'comment', 'run']);
  });

  it('maps rows to the results they make', () => {
    expect(['file', 'task', 'comment', 'run', 'chat', 'message'].map((kind) => resultKindOf(kind as never))).toEqual(['file', 'task', 'task', 'task', 'chat', 'chat']);
  });
});

describe('which files are read, and as what', () => {
  it('reads text-like files up to 1 MiB', () => {
    expect(readsContent({ size: 10, mediaType: 'text/markdown' })).toBe(true);
    expect(readsContent({ size: 10, mediaType: 'application/octet-stream' })).toBe(true);
    expect(readsContent({ size: 10, mediaType: 'image/svg+xml' })).toBe(true);
    expect(readsContent({ size: 2 * 1024 * 1024, mediaType: 'text/plain' })).toBe(false);
    for (const type of ['image/png', 'video/mp4', 'application/pdf', 'application/zip; foo=bar']) expect(isBinaryMediaType(type)).toBe(true);
  });

  it('indexes a task file as a task, with its ID, title and description', () => {
    const text = '---\nid: MKT-12\ntitle: Draft launch emails\nstatus: todo\n---\n\nWrite three emails.\n';
    expect(indexedFile('/Marketing/tasks/MKT-12 Draft launch emails.md', text)).toEqual({
      kind: 'task',
      title: 'Draft launch emails',
      taskId: 'MKT-12',
      body: 'Write three emails.',
    });
    // Unread (binary or too large): its name says what it is.
    expect(indexedFile('/Marketing/tasks/MKT-13 Plan.md', null)).toEqual({ kind: 'task', title: 'Plan', taskId: 'MKT-13', body: '' });
    expect(indexedFile('/Marketing/notes.md', 'Hello')).toEqual({ kind: 'file', title: 'notes.md', taskId: null, body: 'Hello' });
    expect(indexedFile('/Marketing/tasks/sub/notes.md', 'x').kind).toBe('file');
  });
});
