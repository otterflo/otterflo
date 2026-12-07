import { describe, expect, it } from 'vitest';
import {
  applies,
  covers,
  folderPath,
  nameProblem,
  narrowest,
  orderedUses,
  parseFolderPath,
  type RunPlaces,
  runUse,
  type ScopedSecret,
  scopeKey,
  tidyValue,
  treeUse,
  usesProblem,
  valueProblem,
} from '../secret-rules.js';

const DEV = 'team-development';
const MKT = 'team-marketing';
const WEB_MOUNT = 'mount-web';

const workspace = (name: string, id = `${name}-ws`): ScopedSecret => ({ id, name, kind: 'workspace', path: null, teamId: null, mountId: null });
const folder = (name: string, path: string, teamId: string, id = `${name}-${path}`): ScopedSecret => ({ id, name, kind: 'folder', path, teamId, mountId: null });
const repo = (name: string, path: string | null, id = `${name}-repo`): ScopedSecret => ({ id, name, kind: 'repo', path, teamId: DEV, mountId: WEB_MOUNT });

const task = (folderPath: string, checkouts: string[] = []): RunPlaces => ({ folder: folderPath, checkouts, reach: null });
const chat = (teams: string[]): RunPlaces => ({ folder: null, checkouts: [], reach: new Set(teams) });

describe('names', () => {
  it('takes environment variable names', () => {
    for (const name of ['STRIPE_SECRET_KEY', 'SENDGRID_API_KEY', 'ORDERS_DB_URL', 'A', 'X1_2']) expect(nameProblem(name), name).toBeNull();
  });

  it('refuses names that are not one, too long, or reserved', () => {
    for (const name of ['', 'stripe_key', '1KEY', '_KEY', 'MY-KEY', 'MY KEY', 'KEY=1', 'É_KEY']) expect(nameProblem(name), name).not.toBeNull();
    expect(nameProblem('K'.repeat(129))).toMatch(/at most 128/);
    expect(nameProblem('K'.repeat(128))).toBeNull();
    expect(nameProblem('PATH')).toMatch(/set by Otterflo or the agent/);
    for (const name of ['ANTHROPIC_API_KEY', 'OPENAI_BASE_URL', 'OTTERFLO_TOKEN', 'CLAUDE_CODE_X', 'GIT_ASKPASS', 'LD_PRELOAD', 'HTTPS_PROXY', 'NODE_OPTIONS']) {
      expect(nameProblem(name), name).not.toBeNull();
    }
    // A prefix only counts at the start.
    expect(nameProblem('MY_OPENAI_KEY')).toBeNull();
  });
});

describe('values', () => {
  it('drops the line breaks a paste leaves at the end, and nothing else', () => {
    expect(tidyValue('sk_live_0123456789\n')).toBe('sk_live_0123456789');
    expect(tidyValue('sk_live_0123456789\r\n\n')).toBe('sk_live_0123456789');
    expect(tidyValue('  spaced value  ')).toBe('  spaced value  ');
    expect(tidyValue('line one\nline two')).toBe('line one\nline two');
  });

  it('takes 8 to 16,384 characters without NUL', () => {
    expect(valueProblem('12345678')).toBeNull();
    expect(valueProblem('1234567')).toMatch(/at least 8/);
    expect(valueProblem('x'.repeat(16_384))).toBeNull();
    expect(valueProblem('x'.repeat(16_385))).toMatch(/at most 16,384/);
    expect(valueProblem('abcd\0efgh')).toMatch(/NUL/);
  });
});

describe('uses', () => {
  it('needs at least one known kind of run, and keeps W117b’s order', () => {
    expect(usesProblem([])).toMatch(/at least one/);
    expect(usesProblem(['tasks', 'chats'])).toMatch(/tasks isn't a kind of run/);
    expect(usesProblem(['chats', 'routines'])).toBeNull();
    expect(orderedUses(['chats', 'tasks_that_change_it', 'chats'])).toEqual(['tasks_that_change_it', 'chats']);
  });

  it('makes each run one kind of use', () => {
    expect(runUse({ kind: 'task', routineId: null, firingEvent: null })).toBe('tasks_that_change_it');
    expect(runUse({ kind: 'chat', routineId: null, firingEvent: null })).toBe('chats');
    expect(runUse({ kind: 'task', routineId: 'r1', firingEvent: null })).toBe('routines');
    expect(runUse({ kind: 'chat', routineId: 'r1', firingEvent: null })).toBe('routines');
    expect(runUse({ kind: 'task', routineId: 'r1', firingEvent: 'pull_request.comment' })).toBe('routines');
    expect(runUse({ kind: 'task', routineId: 'r1', firingEvent: 'check.failed' })).toBe('fixing_failed_checks');
    expect(runUse({ kind: 'task', routineId: null, firingEvent: null, fixesCheck: true })).toBe('fixing_failed_checks');
  });

  it("makes a helper its top lead's kind of use, never more", () => {
    // A helper is a task run: alone it would change tasks. Its lead decides (contracts/secrets.md, "Which runs").
    const helper = { kind: 'task' as const, routineId: null, firingEvent: null };
    expect(treeUse(helper, null)).toBe('tasks_that_change_it');
    expect(treeUse(helper, { kind: 'task', routineId: null, firingEvent: null })).toBe('tasks_that_change_it');
    // A chat lead's helpers ask, as in chats.
    expect(treeUse(helper, { kind: 'chat', routineId: null, firingEvent: null })).toBe('chats');
    // A routine's helpers carry its id, and are the routine's.
    expect(treeUse({ ...helper, routineId: 'r1' }, { kind: 'chat', routineId: 'r1', firingEvent: null })).toBe('routines');
    expect(treeUse({ ...helper, routineId: 'r1', firingEvent: 'check.failed' }, { kind: 'task', routineId: 'r1', firingEvent: 'check.failed' })).toBe('fixing_failed_checks');
    // A lead fixing a failed check: its helpers fix it too.
    expect(treeUse(helper, { kind: 'task', routineId: null, firingEvent: null, fixesCheck: true })).toBe('fixing_failed_checks');
  });

  it('covers a run when its kind is picked, and for routines only the routines picked', () => {
    const every = { uses: ['tasks_that_change_it', 'routines'], routineIds: null };
    expect(covers(every, 'tasks_that_change_it', null)).toBe(true);
    expect(covers(every, 'routines', 'r1')).toBe(true);
    expect(covers(every, 'chats', null)).toBe(false);
    expect(covers(every, 'fixing_failed_checks', 'r1')).toBe(false);
    const picked = { uses: ['routines'], routineIds: ['r1'] };
    expect(covers(picked, 'routines', 'r1')).toBe(true);
    expect(covers(picked, 'routines', 'r2')).toBe(false);
  });
});

describe('scopes', () => {
  it('reads a folder path: a team folder and the names below it', () => {
    expect(parseFolderPath('/Marketing')).toEqual({ teamName: 'Marketing', subpath: '' });
    expect(parseFolderPath(' /Development/projects/billing/ ')).toEqual({ teamName: 'Development', subpath: 'projects/billing' });
    expect(() => parseFolderPath('/')).toThrow(/as a path/);
    expect(() => parseFolderPath('/Development/../Finance')).toThrow(/".."/);
    expect(() => parseFolderPath(42)).toThrow();
    expect(folderPath('Development', 'web')).toBe('/Development/web');
    expect(folderPath('Marketing', '')).toBe('/Marketing');
  });

  it('keys a name once per scope, folders without case', () => {
    expect(scopeKey({ kind: 'workspace' })).toBe('workspace');
    expect(scopeKey({ kind: 'repo', mountId: WEB_MOUNT })).toBe(`repo:${WEB_MOUNT}`);
    expect(scopeKey({ kind: 'folder', teamId: DEV, subpath: 'Projects/Billing' })).toBe(scopeKey({ kind: 'folder', teamId: DEV, subpath: 'projects/billing' }));
  });

  it("applies to a task run whose folder is inside the scope, or that checks the repo out", () => {
    expect(applies(workspace('K'), task('/Marketing/Spring launch'))).toBe(true);
    expect(applies(folder('K', '/Marketing', MKT), task('/Marketing/Spring launch'))).toBe(true);
    expect(applies(folder('K', '/marketing', MKT), task('/Marketing'))).toBe(true);
    expect(applies(folder('K', '/Marketing/Spring launch', MKT), task('/Marketing'))).toBe(false);
    expect(applies(folder('K', '/Market', MKT), task('/Marketing'))).toBe(false);
    // The run works in /Development, and its checkout of web is at /Development/web.
    expect(applies(repo('K', '/Development/web'), task('/Development', [WEB_MOUNT]))).toBe(true);
    expect(applies(repo('K', '/Development/web'), task('/Development', []))).toBe(false);
    expect(applies(repo('K', '/Development/web'), task('/Development/web/docs'))).toBe(true);
    // An unmounted repo reaches no run.
    expect(applies(repo('K', null), task('/Development', [WEB_MOUNT]))).toBe(false);
  });

  it('applies to a chat run where its person can open the scope’s team folder', () => {
    expect(applies(workspace('K'), chat([]))).toBe(true);
    expect(applies(folder('K', '/Marketing', MKT), chat([MKT]))).toBe(true);
    expect(applies(folder('K', '/Marketing', MKT), chat([DEV]))).toBe(false);
    expect(applies(repo('K', '/Development/web'), chat([DEV]))).toBe(true);
    expect(applies(repo('K', '/Development/web'), chat([MKT]))).toBe(false);
  });

  it('gives a run one secret per name: the narrowest scope', () => {
    const wide = workspace('STRIPE_SECRET_KEY');
    const dev = folder('STRIPE_SECRET_KEY', '/Development', DEV);
    const web = repo('STRIPE_SECRET_KEY', '/Development/web');
    const other = workspace('SENDGRID_API_KEY');
    expect(narrowest([wide, dev, web, other]).map((secret) => secret.id)).toEqual([other.id, web.id]);
    expect(narrowest([web, dev, wide]).map((secret) => secret.id)).toEqual([web.id]);
    expect(narrowest([wide, dev]).map((secret) => secret.id)).toEqual([dev.id]);
    // At the same depth a repo wins over a folder.
    const webFolder = folder('STRIPE_SECRET_KEY', '/Development/web', DEV);
    expect(narrowest([webFolder, web]).map((secret) => secret.id)).toEqual([web.id]);
  });
});
