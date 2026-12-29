import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Keyring } from '../../../encryption/lib/keyring.js';
import { type CursorQuestion, decodeCursor, encodeCursor, type HistoryCursor, markAt } from '../cursor.js';

const sealer = new Keyring([], 'a secret of enough length for a test').sealer('history-cursor');
const ASKED: CursorQuestion = { workspaceId: 'acme', userId: 'alex', who: 'everyone', teamId: null, folderIds: [] };
const TURN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const cursor: HistoryCursor = {
  head: 900,
  files: 850,
  turns: { at: '2026-12-06T09:00:00.123456Z', id: TURN },
  pushed: markAt(new Date('2026-12-06T10:00:00.000Z')),
  unreported: null,
  routines: null,
};
/** A cursor of the same question with something else in it. */
const holding = (text: string) => encodeCursor(cursor, { seal: (_, aad) => sealer.seal(text, aad) }, ASKED);

describe('the history cursor', () => {
  it('reads back as it was, to the microsecond, and fits in an address', () => {
    const value = encodeCursor(cursor, sealer, ASKED);
    expect(decodeCursor(value, sealer, ASKED)).toEqual(cursor);
    expect(value).toMatch(/^[\w.-]{1,700}$/);
  });

  it('tells nobody where a list stopped', () => {
    const value = encodeCursor(cursor, sealer, ASKED);
    const parts = value.split('.').map((part) => Buffer.from(part, 'base64url').toString('utf8'));
    for (const secret of [TURN, '2026-12-06', '900', '850']) expect(parts.join(' ')).not.toContain(secret);
  });

  it('goes on with the question it came from, and no other', () => {
    const value = encodeCursor(cursor, sealer, ASKED);
    const others: Array<Partial<CursorQuestion>> = [{ workspaceId: 'other' }, { userId: 'sam' }, { who: 'agents' }, { teamId: 'marketing' }, { folderIds: ['a'] }];
    for (const other of others) expect(decodeCursor(value, sealer, { ...ASKED, ...other }), JSON.stringify(other)).toBeNull();
    const two = encodeCursor(cursor, sealer, { ...ASKED, folderIds: ['b', 'a'] });
    expect(decodeCursor(two, sealer, { ...ASKED, folderIds: ['a', 'b'] })).toEqual(cursor);
  });

  it('is no cursor when it is broken, made up, or from another version', () => {
    const value = encodeCursor(cursor, sealer, ASKED);
    const [version, iv, tag, text] = value.split('.');
    const broken = {
      empty: '',
      words: 'not a cursor',
      'half of one': value.slice(0, 60),
      'another end': [version, iv, tag, `${text!.slice(0, -4)}AAAA`].join('.'),
      'plain text': Buffer.from(JSON.stringify([1, cursor])).toString('base64url'),
      'another key': encodeCursor(cursor, new Keyring([], 'another secret').sealer('history-cursor'), ASKED),
      'another use of the key': encodeCursor(cursor, new Keyring([], 'a secret of enough length for a test').sealer('secret-value'), ASKED),
      'a later version': holding(JSON.stringify([2, cursor])),
      'something else, sealed': holding('null'),
      'too long': `${value}${'A'.repeat(2000)}`,
    };
    expect(decodeCursor(holding(JSON.stringify([1, cursor])), sealer, ASKED)).toEqual(cursor);
    for (const [what, each] of Object.entries(broken)) expect(decodeCursor(each, sealer, ASKED), what).toBeNull();
  });

  it('still opens after a new key was put on top', () => {
    const [one, two] = [randomBytes(32), randomBytes(32)];
    const value = encodeCursor(cursor, new Keyring([{ kid: 'k1', key: one }], 'secret').sealer('history-cursor'), ASKED);
    const after = new Keyring([{ kid: 'k2', key: two }, { kid: 'k1', key: one }], 'secret').sealer('history-cursor');
    expect(decodeCursor(value, after, ASKED)).toEqual(cursor);
  });
});

describe('markAt', () => {
  it('comes before everything of its own millisecond', () => {
    expect(markAt(new Date('2026-12-06T10:00:00.123Z')).at > '2026-12-06T10:00:00.123456Z').toBe(true);
    expect(markAt(new Date('2026-12-06T10:00:00.123Z')).at < '2026-12-06T10:00:00.124000Z').toBe(true);
  });
});
