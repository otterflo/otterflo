import { describe, expect, it } from 'vitest';
import type { ItemGrant, RootGrants } from '../../../tokens/lib/access-token.js';
import { mayChangeIcon } from '../icon-rules.js';

// A team folder's root, and a person's private root (UUIDv8, as chats/lib/chat-files.ts reads them).
const TEAM = '11111111-1111-4111-8111-111111111111';
const PRIVATE = '22222222-2222-8222-8222-222222222222';
const ALL: RootGrants = { '*': ['list', 'read', 'write'] };

const node = (id: string, rootId: string, path: string) => ({ id, rootId, path });
const item = (id: string, write: boolean): ItemGrant => ({ node: id, root: PRIVATE, actions: write ? ['list', 'read', 'write'] : ['list', 'read'], as: id });

describe('mayChangeIcon', () => {
  it('lets a root with write change it, and `*` reach team folders', () => {
    expect(mayChangeIcon({ [TEAM]: ['list', 'read', 'write'] }, [], node('a', TEAM, '/Team/a.md'))).toBe(true);
    expect(mayChangeIcon({ [TEAM]: ['list', 'read'] }, [], node('a', TEAM, '/Team/a.md'))).toBe(false);
    expect(mayChangeIcon(ALL, [], node('a', TEAM, '/Team/a.md'))).toBe(true);
  });

  it("never lets `*` reach someone's private root: an admin who can only view a shared item can't change it", () => {
    expect(mayChangeIcon(ALL, [], node('a', PRIVATE, '/Private/a.md'))).toBe(false);
    expect(mayChangeIcon(ALL, [item('a', false)], node('a', PRIVATE, '/Private/a.md'))).toBe(false);
    expect(mayChangeIcon(ALL, [item('a', true)], node('a', PRIVATE, '/Private/a.md'))).toBe(true);
  });

  it('lets what is inside a folder shared to edit change, and nothing beside it', () => {
    const paths = new Map([['f', '/Private/Plans']]);
    expect(mayChangeIcon({}, [item('f', true)], node('x', PRIVATE, '/Private/Plans/x.md'), paths)).toBe(true);
    expect(mayChangeIcon({}, [item('f', true)], node('y', PRIVATE, '/Private/Plans 2/y.md'), paths)).toBe(false);
    expect(mayChangeIcon({}, [item('f', false)], node('x', PRIVATE, '/Private/Plans/x.md'), paths)).toBe(false);
  });

  it("lets the person's own private root (named in roots) change it", () => {
    expect(mayChangeIcon({ [PRIVATE]: ['list', 'read', 'write'] }, [], node('a', PRIVATE, '/Private/a.md'))).toBe(true);
  });
});
