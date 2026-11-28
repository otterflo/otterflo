import { describe, expect, it } from 'vitest';
import { limitWrites, narrowGrants } from '../../../tokens/services/storage-access.service.js';
import { type RootGrants, rootGrants } from '../../../tokens/lib/access-token.js';
import { chatMapScope } from '../../../workspace-map/lib/chat-scope.js';
import { allows, narrowingOf, runTokenOptions } from '../run-storage.js';

const GENERAL = '00000000-0000-4000-8000-0000000000a1';
const MARKETING = '00000000-0000-4000-8000-0000000000a2';
const FINANCE = '00000000-0000-4000-8000-0000000000a3';

/** What StorageAccessService.issue mints with the options, from the person's grants. */
function minted(grants: RootGrants, options: ReturnType<typeof runTokenOptions>): RootGrants {
  const granted = options.onlyRoots ? narrowGrants(grants, options.onlyRoots) : grants;
  return limitWrites(granted, options.writeRoots);
}

const member = rootGrants('member', [GENERAL, MARKETING, FINANCE]);
const owner = rootGrants('owner', []);

describe("a run's storage token", () => {
  it('for a task run reads every root its person can open and writes its folder’s root only', () => {
    const options = runTokenOptions({ kind: 'task' }, { taskRoot: MARKETING });
    expect(minted(member, options)).toEqual({
      [GENERAL]: ['list', 'read'],
      [MARKETING]: ['list', 'read', 'write'],
      [FINANCE]: ['list', 'read'],
    });
    expect(minted(owner, options)).toEqual({ '*': ['list', 'read'], [MARKETING]: ['list', 'read', 'write'] });
    // Without write in the folder's root, it writes nowhere.
    expect(minted({ [MARKETING]: ['list', 'read'] }, options)).toEqual({ [MARKETING]: ['list', 'read'] });
  });

  it('for a chat only its person reads, reads every root they can open and writes nothing', () => {
    const narrowing = narrowingOf(chatMapScope('u-alex', [{ userId: 'u-alex', access: { all: false, roots: new Set([GENERAL, MARKETING, FINANCE]) } }]));
    expect(narrowing).toEqual({ shared: false, roots: null });
    const options = runTokenOptions({ kind: 'chat' }, { narrowing });
    expect(minted(member, options)).toEqual({ [GENERAL]: ['list', 'read'], [MARKETING]: ['list', 'read'], [FINANCE]: ['list', 'read'] });
    expect(minted(owner, options)).toEqual({ '*': ['list', 'read'] });
  });

  it('for a chat already shared, reads only what every reader could open then, of what its person can', () => {
    const narrowing = narrowingOf(
      chatMapScope('u-alex', [
        { userId: 'u-alex', access: { all: true, roots: new Set() } },
        { userId: 'u-sam', access: { all: false, roots: new Set([GENERAL, MARKETING]) } },
        { userId: 'u-dana', access: { all: false, roots: new Set([GENERAL, MARKETING, FINANCE]) } },
      ]),
    );
    expect(narrowing).toEqual({ shared: true, roots: [GENERAL, MARKETING].sort() });
    const options = runTokenOptions({ kind: 'chat' }, { narrowing });
    expect(minted(owner, options)).toEqual({ [GENERAL]: ['list', 'read'], [MARKETING]: ['list', 'read'] });
    // The person lost Marketing since: it is gone from the next token.
    expect(minted(rootGrants('member', [GENERAL, FINANCE]), options)).toEqual({ [GENERAL]: ['list', 'read'] });
  });

  it('for a chat shared only with owners and admins, narrows nothing', () => {
    const narrowing = narrowingOf(
      chatMapScope('u-alex', [
        { userId: 'u-alex', access: { all: false, roots: new Set([GENERAL]) } },
        { userId: 'u-sam', access: { all: true, roots: new Set() } },
      ]),
    );
    expect(narrowing).toEqual({ shared: true, roots: null });
    expect(minted(member, runTokenOptions({ kind: 'chat' }, { narrowing }))).toEqual({
      [GENERAL]: ['list', 'read'],
      [MARKETING]: ['list', 'read'],
      [FINANCE]: ['list', 'read'],
    });
  });

  it('tells whether grants reach a root', () => {
    expect(allows({ '*': ['list', 'read'] }, FINANCE, 'read')).toBe(true);
    expect(allows({ [GENERAL]: ['list'] }, GENERAL, 'read')).toBe(false);
    expect(allows({ [GENERAL]: ['list', 'read'] }, FINANCE, 'read')).toBe(false);
  });
});
