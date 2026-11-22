import { beforeEach, describe, expect, it } from 'vitest';
import { StorageClient } from '../../storage/client.js';
import { FakeSandbox } from '../../testing/fake-sandbox.js';
import { FakeStorage } from '../../testing/fake-storage.js';
import { copyIn, saveBack } from '../sync.js';

let storage: FakeStorage;
let client: StorageClient;
let sandbox: FakeSandbox;

beforeEach(() => {
  storage = new FakeStorage();
  client = new StorageClient({ baseUrl: 'http://storage.test', token: async () => 'token', fetch: storage.fetch });
  sandbox = new FakeSandbox({ workdir: '/workspace' });
  storage.addFile('/Marketing/Spring launch/brief.md', '# Brief');
  storage.addFile('/Marketing/Spring launch/emails/announce.md', 'Hello');
  storage.addFolder('/Marketing/Spring launch/assets');
  storage.addFile('/Marketing/Other/elsewhere.md', 'Not copied');
});

describe('copyIn', () => {
  it('copies the folder into the workdir and remembers each version', async () => {
    storage.saveAsSomeoneElse('/Marketing/Spring launch/brief.md', '# Brief v2');
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/marketing/spring launch/' });
    expect(snapshot.folder).toBe('/Marketing/Spring launch');
    expect(sandbox.text('brief.md')).toBe('# Brief v2');
    expect(sandbox.text('emails/announce.md')).toBe('Hello');
    expect(sandbox.files.has('/workspace/elsewhere.md')).toBe(false);
    expect(sandbox.folders.has('/workspace/assets')).toBe(true);
    expect(snapshot.files.get('brief.md')?.version).toBe(2);
    expect(snapshot.files.get('emails/announce.md')?.version).toBe(1);
  });

  it('refuses a folder that is too big, before copying anything', async () => {
    await expect(copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch', limits: { maxFiles: 1 } })).rejects.toThrow(
      /has 2 files; a run can copy at most 1/,
    );
    expect(sandbox.files.size).toBe(0);
  });

  it('says so when the folder is missing', async () => {
    await expect(copyIn({ storage: client, sandbox, folder: '/Sales/Q4' })).rejects.toThrow(/Nothing at \/Sales\/Q4/);
  });
});

describe('saveBack', () => {
  it('saves changed files with their base version and creates new ones', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.put('brief.md', '# Brief, edited by the agent');
    sandbox.put('emails/reminder.md', 'Reminder');
    sandbox.put('notes/new/ideas.md', 'Ideas');
    sandbox.put('node_modules/pkg/index.js', 'ignored');
    sandbox.put('.git/HEAD', 'ignored');

    const result = await saveBack({ storage: client, sandbox, snapshot });
    expect(result).toEqual({
      saved: ['/Marketing/Spring launch/brief.md'],
      created: ['/Marketing/Spring launch/emails/reminder.md', '/Marketing/Spring launch/notes/new/ideas.md'],
      deleted: [],
      conflicts: [],
      skipped: [],
    });
    expect(storage.text('/Marketing/Spring launch/brief.md')).toBe('# Brief, edited by the agent');
    expect(storage.version('/Marketing/Spring launch/brief.md')).toBe(2);
    expect(storage.text('/Marketing/Spring launch/notes/new/ideas.md')).toBe('Ideas');
    expect(storage.exists('/Marketing/Spring launch/node_modules')).toBe(false);
    const put = storage.requests.find((request) => request.method === 'PUT');
    expect(put?.path).toMatch(/\/content\?baseVersion=1$/);
  });

  it('returns a conflict instead of overwriting a file someone saved during the run', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    storage.saveAsSomeoneElse('/Marketing/Spring launch/brief.md', '# Marcus changed this');
    sandbox.put('brief.md', '# The agent changed this');

    const result = await saveBack({ storage: client, sandbox, snapshot });
    expect(result.saved).toEqual([]);
    expect(result.conflicts).toEqual([{ path: '/Marketing/Spring launch/brief.md', reason: 'Someone saved version 2 during the run.' }]);
    expect(storage.text('/Marketing/Spring launch/brief.md')).toBe('# Marcus changed this');
  });

  it('returns a conflict when someone created the same new file', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    storage.addFile('/Marketing/Spring launch/summary.md', 'Theirs');
    sandbox.put('SUMMARY.md', 'Mine');
    const result = await saveBack({ storage: client, sandbox, snapshot });
    expect(result.conflicts).toEqual([{ path: '/Marketing/Spring launch/SUMMARY.md', reason: 'Someone created a file with this name during the run.' }]);
  });

  it('leaves unchanged files alone', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    const before = storage.requests.length;
    const result = await saveBack({ storage: client, sandbox, snapshot });
    expect(result.saved).toEqual([]);
    expect(result.created).toEqual([]);
    expect(storage.requests.slice(before).filter((request) => request.method !== 'GET')).toEqual([]);
  });

  it('reports deleted files and only deletes them with applyDeletes', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.files.delete('/workspace/emails/announce.md');

    const reported = await saveBack({ storage: client, sandbox, snapshot });
    expect(reported.deleted).toEqual(['/Marketing/Spring launch/emails/announce.md']);
    expect(storage.exists('/Marketing/Spring launch/emails/announce.md')).toBe(true);

    const applied = await saveBack({ storage: client, sandbox, snapshot, applyDeletes: true });
    expect(applied.deleted).toEqual(['/Marketing/Spring launch/emails/announce.md']);
    expect(storage.exists('/Marketing/Spring launch/emails/announce.md')).toBe(false);
  });

  it('does not delete a file someone saved during the run', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    storage.saveAsSomeoneElse('/Marketing/Spring launch/brief.md', 'Newer');
    sandbox.files.delete('/workspace/brief.md');
    const result = await saveBack({ storage: client, sandbox, snapshot, applyDeletes: true });
    expect(result.conflicts).toEqual([{ path: '/Marketing/Spring launch/brief.md', reason: 'Someone saved it during the run, so it was not deleted.' }]);
    expect(storage.exists('/Marketing/Spring launch/brief.md')).toBe(true);
  });

  it('skips files that are too large', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.put('big.bin', 'x'.repeat(2048));
    const result = await saveBack({ storage: client, sandbox, snapshot, limits: { maxFileBytes: 1024 } });
    expect(result.skipped).toEqual([{ path: '/Marketing/Spring launch/big.bin', reason: 'Larger than 1 KiB.' }]);
  });

  it('cannot create new team folders when the run has the whole workspace', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/' });
    expect(sandbox.text('Marketing/Spring launch/brief.md')).toBe('# Brief');
    sandbox.put('New team/file.md', 'x');
    sandbox.put('Marketing/added.md', 'y');
    const result = await saveBack({ storage: client, sandbox, snapshot });
    expect(result.created).toEqual(['/Marketing/added.md']);
    expect(result.skipped).toEqual([{ path: '/New team/file.md', reason: 'A run can not create new team folders.' }]);
  });
});
