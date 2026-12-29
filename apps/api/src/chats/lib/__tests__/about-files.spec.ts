import { describe, expect, it } from 'vitest';
import { readerFor } from '../../../sharing/lib/hidden-parts.js';
import { fileOpen, fileRootsNow, followedFile, KNOWN_FILE } from '../about-files.js';
import { storedAbout } from '../message-about.js';

const MARKETING = '11111111-1111-4111-8111-111111111111';
const FINANCE = '22222222-2222-4222-8222-222222222222';
const PRIVATE = '33333333-3333-8333-8333-333333333333';
const teams = [
  { id: 't1', name: 'Marketing', key: 'MKT', rootId: MARKETING },
  { id: 't2', name: 'Finance', key: 'FIN', rootId: FINANCE },
];
/** Sam opens Marketing only. */
const sam = readerFor(teams, { all: false, roots: new Set([MARKETING]) });
const alex = readerFor(teams, { all: true, roots: new Set() });

const about = (rootId: string, rule?: Record<string, unknown>) => storedAbout('node', { id: 'n1', name: 'Pay.md', file: { nodeId: 'n1', rootId }, ...(rule ? { rule } : {}) }, []);

describe('fileOpen', () => {
  it('is for who opens the folder it was in, and the one it is in now', () => {
    expect(fileOpen({ about: about(MARKETING, KNOWN_FILE), own: false }, sam, MARKETING)).toBe(true);
    expect(fileOpen({ about: about(FINANCE, KNOWN_FILE), own: false }, sam, FINANCE)).toBe(false);
    // It moved to a folder Sam can't open, or came from one.
    expect(fileOpen({ about: about(MARKETING, KNOWN_FILE), own: false }, sam, FINANCE)).toBe(false);
    expect(fileOpen({ about: about(FINANCE, KNOWN_FILE), own: false }, sam, MARKETING)).toBe(false);
    expect(fileOpen({ about: about(MARKETING, KNOWN_FILE), own: true }, sam, FINANCE)).toBe(false);
    expect(fileOpen({ about: about(MARKETING, KNOWN_FILE), own: false }, alex, FINANCE)).toBe(true);
  });

  it('is only its sender’s once the file is gone, or in someone’s Private', () => {
    expect(fileOpen({ about: about(MARKETING, KNOWN_FILE), own: false }, sam, null)).toBe(false);
    expect(fileOpen({ about: about(MARKETING, KNOWN_FILE), own: false }, alex, null)).toBe(false);
    expect(fileOpen({ about: about(MARKETING, KNOWN_FILE), own: true }, sam, null)).toBe(true);
  });

  it('goes by the folder it was in for what no index has: a plain folder', () => {
    expect(fileOpen({ about: about(MARKETING), own: false }, sam, null)).toBe(true);
    expect(fileOpen({ about: about(FINANCE), own: false }, sam, null)).toBe(false);
  });

  it('goes by it for a file sent as it was made, until the index has had the time to take it', () => {
    const now = Date.now();
    const made = (minutesAgo: number) => ({ about: about(MARKETING, { since: now - minutesAgo * 60_000 }), own: false });
    expect(fileOpen(made(1), sam, null, now)).toBe(true);
    expect(fileOpen(made(11), sam, null, now)).toBe(false);
    expect(fileOpen({ ...made(11), own: true }, sam, null, now)).toBe(true);
    // Where the index has it counts at once.
    expect([fileOpen(made(1), sam, FINANCE, now), fileOpen(made(11), sam, MARKETING, now)]).toEqual([false, true]);
  });

  it("never opens another person's own file, and every reader opens the chat's", () => {
    const mine = storedAbout('node', { id: 'n1', name: 'Notes.md', file: { nodeId: 'n1', rootId: PRIVATE, myFile: { name: 'Notes.md', size: 1, mediaType: null } } }, []);
    expect(fileOpen({ about: mine, own: false }, alex, null)).toBe(false);
    expect(fileOpen({ about: mine, own: true }, sam, null)).toBe(true);
    const pasted = storedAbout('node', { id: 'n1', name: 'Shot.png', file: { nodeId: 'n1', rootId: PRIVATE, chatFile: { name: 'Shot.png', size: 1, mediaType: null } } }, []);
    expect(fileOpen({ about: pasted, own: false }, sam, null)).toBe(true);
    expect(fileOpen({ about: storedAbout('routine', { id: 'r1', name: 'Weekly' }, []), own: true }, alex, MARKETING)).toBe(false);
  });
});

describe('followedFile', () => {
  it('is the file itself, and for a design or a project the file that makes the folder one', () => {
    expect(followedFile(about(MARKETING, KNOWN_FILE))).toBe('n1');
    expect(followedFile(about(MARKETING, { marker: 'n2', ...KNOWN_FILE }))).toBe('n2');
    expect(followedFile(about(MARKETING))).toBe('n1');
  });
});

describe('fileRootsNow', () => {
  it('asks once for all of them, and not at all for none', async () => {
    const asked: unknown[][] = [];
    const query = async (_sql: string, params: unknown[]) => {
      asked.push(params);
      return [{ node_id: 'n1', root_id: MARKETING }];
    };
    expect(await fileRootsNow(query, [])).toEqual(new Map());
    expect(await fileRootsNow(query, ['n1', 'n2', 'n1'])).toEqual(new Map([['n1', MARKETING]]));
    expect(asked).toEqual([[['n1', 'n2']]]);
  });
});
