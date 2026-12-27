import { describe, expect, it } from 'vitest';
import { isAtOrInside } from '../../../github/lib/mount-paths.js';
import { reachesFurther, type UsableSecret } from '../secret-reach.js';
import { applies, covers, narrowest, type RunPlaces, SECRET_USES, scopeKey, type SecretUse } from '../secret-rules.js';

const DEV = 'development';
const MKT = 'marketing';
const SALES = 'sales';

type Scope = Pick<UsableSecret, 'kind' | 'path' | 'teamId' | 'mountId'>;
const everywhere: Scope = { kind: 'workspace', path: null, teamId: null, mountId: null };
const folder = (path: string): Scope => ({ kind: 'folder', path, teamId: path.split('/')[1]!.toLowerCase(), mountId: null });
const repo = (path: string): Scope => ({ kind: 'repo', path, teamId: path.split('/')[1]!.toLowerCase(), mountId: `mount:${path}` });
/** A repo that isn't mounted anymore reaches no run. */
const unmounted: Scope = { kind: 'repo', path: null, teamId: DEV, mountId: 'mount:gone' };

const secret = (id: string, scope: Scope, uses: readonly SecretUse[] = ['tasks_that_change_it'], more: Partial<UsableSecret> = {}): UsableSecret => ({ id, name: 'KEY', uses, routineIds: null, ...scope, ...more });

describe('whether a change of secrets reaches further', () => {
  const only = (before: Partial<UsableSecret>, after: Partial<UsableSecret>): boolean => {
    const one = secret('one', folder('/Development/web'), ['routines'], { routineIds: ['nightly'] });
    return reachesFurther([{ ...one, ...before }], [{ ...one, ...after }]);
  };

  it.each<[string, Partial<UsableSecret>, Partial<UsableSecret>, boolean]>([
    ['the same', {}, {}, false],
    ['a new name', {}, { name: 'OTHER' }, false],
    ['a folder deeper', {}, folder('/Development/web/server'), false],
    ['the same folder in other letters', {}, folder('/development/WEB'), false],
    ['the folder above', {}, folder('/Development'), true],
    ['the folder beside it', {}, folder('/Development/api'), true],
    ['a folder that starts with its name', {}, folder('/Development/website'), true],
    ['another team folder', {}, folder('/Marketing'), true],
    ['the whole workspace', {}, everywhere, true],
    // A run above a repo has it checked out, so a repo reaches more than its folder.
    ["the folder's repo", {}, repo('/Development/web'), true],
    ["the repo's folder", repo('/Development/web'), folder('/Development/web'), false],
    ['a repo in its folder', folder('/Development'), repo('/Development/web'), false],
    ['a repo in its folder, for runs above that folder', folder('/Development/projects'), repo('/Development/projects/web'), true],
    ['a repo that is no longer mounted', repo('/Development/web'), unmounted, false],
    ['a repo mounted again', unmounted, repo('/Development/web'), true],
    ['one more routine', {}, { routineIds: ['nightly', 'weekly'] }, true],
    ['another routine', {}, { routineIds: ['weekly'] }, true],
    ['every routine', {}, { routineIds: null }, true],
    ['fewer routines', { routineIds: null }, { routineIds: ['nightly'] }, false],
    ['another kind of run', {}, { uses: ['routines', 'chats'] }, true],
    ['chats in place of routines', {}, { uses: ['chats'], routineIds: null }, true],
    ['fewer kinds of runs', { uses: ['routines', 'chats'] }, { uses: ['chats'], routineIds: null }, false],
  ])('%s', (_, before, after, further) => {
    expect(only(before, after)).toBe(further);
  });

  it('sees one that takes the place of another with its name', () => {
    const live = secret('live', everywhere);
    const test = secret('test', repo('/Development/web'));
    expect(reachesFurther([live, test], [live])).toBe(true);
    expect(reachesFurther([live, test], [test])).toBe(false);
    expect(reachesFurther([live, test], [live, { ...test, name: 'TEST_KEY' }])).toBe(true);
    expect(reachesFurther([live, test], [{ ...live, name: 'LIVE_KEY' }, test])).toBe(true);
    expect(reachesFurther([live, test], [live, { ...test, uses: ['chats'] }])).toBe(true);
    // The other one is for other runs, so nothing takes its place.
    const chats = secret('chats', everywhere, ['chats']);
    expect(reachesFurther([chats, test], [chats])).toBe(false);
    // Nor when one between them does.
    const between = secret('between', folder('/Development'));
    expect(reachesFurther([live, between, test], [live, between])).toBe(true);
    expect(reachesFurther([live, between, { ...test, uses: ['chats'] }], [live, between])).toBe(false);
  });

  it('sees which of two team folders wins in a chat', () => {
    const chats = (id: string, path: string) => secret(id, folder(path), ['chats']);
    // The older one won for people in both; the other one wins once the older is gone.
    expect(reachesFurther([chats('old', '/Development'), chats('new', '/Marketing')], [chats('new', '/Marketing')])).toBe(true);
    // Deeper wins, so nobody gets one they didn't get before.
    expect(reachesFurther([chats('old', '/Development/web'), chats('new', '/Marketing')], [chats('old', '/Development/web/server'), chats('new', '/Marketing')])).toBe(false);
  });

  it('starts with nothing', () => {
    expect(reachesFurther([], [])).toBe(false);
    expect(reachesFurther([], [secret('one', everywhere)])).toBe(true);
    expect(reachesFurther([secret('one', everywhere)], [])).toBe(false);
  });
});

// Every run there can be in a small workspace: tasks in each folder, with the repos inside it checked
// out, those a chat's agent started too, routines' chats in their team folder, and chats of people in
// any of the teams, the ones that fix a failed check too.
describe('against every run of a small workspace', () => {
  const REPOS = ['/Development/web', '/Development/projects/app', '/Marketing/site'];
  const FOLDERS = [
    ...['/Development', '/Development/projects', '/Development/projects/app', '/Development/projects/app/server', '/Development/web', '/Development/web/server'],
    ...['/Marketing', '/Marketing/site', '/Sales'],
  ].flatMap((path) => [path, `${path}/other`]);
  const ROUTINES = ['nightly', 'weekly', 'monthly'];
  const TEAMS = [DEV, MKT, SALES];

  const runs: Array<{ use: SecretUse; routineId: string | null; places: RunPlaces }> = [];
  const nowhere: RunPlaces = { folder: null, checkouts: [], reach: new Set() };
  for (const path of FOLDERS) {
    const places: RunPlaces = { folder: path, checkouts: REPOS.filter((at) => isAtOrInside(at, path)).map((at) => `mount:${at}`), reach: null };
    for (const use of ['tasks_that_change_it', 'fixing_failed_checks', 'chats'] as const) runs.push({ use, routineId: null, places }, { use, routineId: null, places: nowhere });
    for (const routineId of ROUTINES) {
      runs.push({ use: 'routines', routineId, places });
      if (path.split('/').length === 2) runs.push({ use: 'routines', routineId, places: { folder: path, checkouts: [], reach: null } });
    }
  }
  for (let set = 0; set < 1 << TEAMS.length; set++) {
    const places: RunPlaces = { folder: null, checkouts: [], reach: new Set(TEAMS.filter((_, i) => set & (1 << i))) };
    for (const use of ['chats', 'fixing_failed_checks'] as const) runs.push({ use, routineId: null, places });
  }
  const got = (secrets: readonly UsableSecret[], run: (typeof runs)[number]) =>
    narrowest(secrets.filter((one) => covers(one, run.use, run.routineId) && applies(one, run.places))).map((one) => one.id);
  const further = (before: readonly UsableSecret[], after: readonly UsableSecret[]) => runs.some((run) => got(after, run).some((id) => !got(before, run).includes(id)));

  /** The same numbers every time. */
  let state = 20_261;
  const upTo = (n: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % n;
  };
  const pick = <T>(from: readonly T[]): T => from[upTo(from.length)]!;
  const some = <T>(from: readonly T[]): T[] => {
    const picked = from.filter(() => upTo(2));
    return picked.length ? picked : [pick(from)];
  };
  const anyScope = (): Scope => [everywhere, folder(pick(FOLDERS.filter((path) => !path.endsWith('/other')))), repo(pick(REPOS)), unmounted][pick([0, 1, 1, 2, 2, 3])]!;
  const anyUses = (): Pick<UsableSecret, 'uses' | 'routineIds'> => {
    const uses = some(SECRET_USES);
    return { uses, routineIds: uses.includes('routines') && upTo(2) ? some(ROUTINES) : null };
  };
  const anyName = () => pick(['KEY', 'KEY', 'OTHER']);

  it('agrees with what each of them gets', () => {
    const seen = { further: 0, not: 0 };
    for (let round = 0; round < 6_000; round++) {
      const secrets: UsableSecret[] = [];
      const taken = new Set<string>();
      for (let i = 0, count = 1 + upTo(4); i < count; i++) {
        const one: UsableSecret = { id: `s${i}`, name: anyName(), ...anyScope(), ...anyUses() };
        const key = `${one.name} ${scopeKey(one)} ${one.path}`;
        if (!taken.has(key)) secrets.push(one);
        taken.add(key);
      }
      const at = upTo(secrets.length);
      const changed = { ...secrets[at]!, ...pick([() => ({ name: anyName() }), anyScope, anyUses, () => ({ ...anyScope(), ...anyUses() })])() };
      const after = secrets.flatMap((one, i) => (i !== at ? [one] : round % 4 ? [changed] : []));
      const truth = further(secrets, after);
      if (reachesFurther(secrets, after) !== truth) expect({ secrets, after, further: !truth }).toEqual({ secrets, after, further: truth });
      seen[truth ? 'further' : 'not']++;
    }
    expect(seen.further).toBeGreaterThan(1_000);
    expect(seen.not).toBeGreaterThan(1_000);
  });
});
