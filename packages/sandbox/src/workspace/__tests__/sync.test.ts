import { beforeEach, describe, expect, it } from 'vitest';
import { StorageClient } from '../../storage/client.js';
import { FakeSandbox } from '../../testing/fake-sandbox.js';
import { FakeStorage } from '../../testing/fake-storage.js';
import { copyIn, DEFAULT_EXCLUDE, SaveBackError, saveBack } from '../sync.js';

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

  it("stops the sandbox user's processes before it lists the files", async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    const before = sandbox.execs.length;
    await saveBack({ storage: client, sandbox, snapshot });
    const commands = sandbox.execs.slice(before).map((exec) => exec.command.join(' '));
    expect(commands[0]).toBe('sh -c kill -STOP -1 2>/dev/null; exit 0');
    expect(commands[1]).toMatch(/^find \./);
    // No timeout wrapper: it would be one of the user's processes, and stopped too.
    expect(sandbox.execs[before]!.options.timeoutMs).toBeUndefined();
  });

  it('saves the other files when one cannot be read, and says which', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.put('brief.md', '# Brief, edited');
    sandbox.put('locked.md', 'chmod 000');
    sandbox.put('emails/announce.md', 'Hello again');
    sandbox.readFailures.set('/workspace/locked.md', new Error('Permission denied'));
    sandbox.readFailures.set('/workspace/emails/announce.md', new Error('Permission denied'));
    const result = await saveBack({ storage: client, sandbox, snapshot });
    expect(result.saved).toEqual(['/Marketing/Spring launch/brief.md']);
    expect(result.skipped).toEqual([
      { path: '/Marketing/Spring launch/emails/announce.md', reason: 'It could not be read in the sandbox.' },
      { path: '/Marketing/Spring launch/locked.md', reason: 'It could not be read in the sandbox.' },
    ]);
    // An unreadable file is not taken as deleted.
    expect(result.deleted).toEqual([]);
    expect(storage.text('/Marketing/Spring launch/brief.md')).toBe('# Brief, edited');
  });

  it('skips a file whose read fails, and saves the rest', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.put('a.md', 'A');
    sandbox.put('b.md', 'B');
    sandbox.onExec = () => undefined;
    const read = sandbox.readFile.bind(sandbox);
    sandbox.readFile = async (path, options) => {
      if (path.endsWith('/a.md')) throw new Error('The archive is damaged.');
      return read(path, options);
    };
    const result = await saveBack({ storage: client, sandbox, snapshot });
    expect(result.created).toEqual(['/Marketing/Spring launch/b.md']);
    expect(result.skipped).toEqual([{ path: '/Marketing/Spring launch/a.md', reason: 'The archive is damaged.' }]);
  });

  it('fails instead of taking files as deleted when the listing was cut short', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.onExec = (command) => (command[0] === 'find' ? { exitCode: 0, stdout: '7 brief.md\0', stderr: 'Output was cut at 10485760 bytes.', truncated: true } : undefined);
    await expect(saveBack({ storage: client, sandbox, snapshot, applyDeletes: true })).rejects.toThrow(/more files than Otterflo can list/);
    expect(storage.exists('/Marketing/Spring launch/emails/announce.md')).toBe(true);
  });

  it('saves at most the run’s limits, changed files first, and reports the rest', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.put('brief.md', '# Brief, edited');
    sandbox.put('new-1.md', 'one');
    sandbox.put('new-2.md', 'two');
    sandbox.put('new-3.md', 'three');
    const byCount = await saveBack({ storage: client, sandbox, snapshot, limits: { maxSaveFiles: 2 } });
    expect(byCount.saved).toEqual(['/Marketing/Spring launch/brief.md']);
    expect(byCount.created).toEqual(['/Marketing/Spring launch/new-1.md']);
    expect(byCount.skipped).toEqual([
      { path: '/Marketing/Spring launch/new-2.md', reason: "Over the run's limit of 2 files saved back." },
      { path: '/Marketing/Spring launch/new-3.md', reason: "Over the run's limit of 2 files saved back." },
    ]);

    const fresh = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.put('big-a.md', 'a'.repeat(1500));
    sandbox.put('small.md', 'b'.repeat(100));
    const byBytes = await saveBack({ storage: client, sandbox, snapshot: fresh, limits: { maxSaveBytes: 1024 } });
    expect(byBytes.created).toEqual(['/Marketing/Spring launch/new-2.md', '/Marketing/Spring launch/new-3.md', '/Marketing/Spring launch/small.md']);
    expect(byBytes.skipped).toEqual([{ path: '/Marketing/Spring launch/big-a.md', reason: "Over the run's limit of 1 KiB saved back." }]);
  });

  it('renames a file renamed only in case, instead of a conflict and a deletion', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.files.delete('/workspace/brief.md');
    sandbox.put('Brief.md', '# Brief, renamed and edited');
    const result = await saveBack({ storage: client, sandbox, snapshot, applyDeletes: true });
    expect(result).toEqual({ saved: ['/Marketing/Spring launch/Brief.md'], created: [], deleted: [], conflicts: [], skipped: [] });
    expect(storage.text('/Marketing/Spring launch/Brief.md')).toBe('# Brief, renamed and edited');
    expect(storage.version('/Marketing/Spring launch/brief.md')).toBe(2);
    const node = await client.resolve('/Marketing/Spring launch/brief.md');
    expect(node?.name).toBe('Brief.md');
  });

  it('renames a folder renamed only in case, with its files', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.files.delete('/workspace/emails/announce.md');
    sandbox.put('Emails/announce.md', 'Hello');
    const result = await saveBack({ storage: client, sandbox, snapshot, applyDeletes: true });
    expect(result).toMatchObject({ saved: ['/Marketing/Spring launch/Emails/announce.md'], deleted: [], conflicts: [], skipped: [] });
    expect((await client.resolve('/Marketing/Spring launch/emails'))?.name).toBe('Emails');
    expect(storage.version('/Marketing/Spring launch/Emails/announce.md')).toBe(1);
  });

  it('keeps one of two new files whose names differ only in case', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.put('notes.md', 'lower');
    sandbox.put('NOTES.md', 'upper');
    sandbox.put('BRIEF.md', 'a second brief');
    const result = await saveBack({ storage: client, sandbox, snapshot });
    expect(result.created).toEqual(['/Marketing/Spring launch/NOTES.md']);
    expect(result.conflicts).toEqual([]);
    const reason = 'Another file has the same name in a different case, and the workspace treats them as one name.';
    expect(result.skipped).toEqual([
      { path: '/Marketing/Spring launch/BRIEF.md', reason },
      { path: '/Marketing/Spring launch/notes.md', reason },
    ]);
  });

  it('tries again while the storage service restarts', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.put('brief.md', '# Brief, edited');
    storage.unavailable = 2;
    const result = await saveBack({ storage: client, sandbox, snapshot, retry: { attempts: 3, delayMs: 1 } });
    expect(result.saved).toEqual(['/Marketing/Spring launch/brief.md']);
  });

  it('stops with what it saved when the storage service stays down', async () => {
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch' });
    sandbox.put('brief.md', '# Brief, edited');
    sandbox.put('emails/new.md', 'New');
    const save = client.save.bind(client);
    client.save = async (...args) => {
      const saved = await save(...args);
      storage.unavailable = 1_000;
      return saved;
    };
    const error = await saveBack({ storage: client, sandbox, snapshot, retry: { attempts: 2, delayMs: 1 } }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SaveBackError);
    expect((error as SaveBackError).message).toBe('The storage service is restarting.');
    expect((error as SaveBackError).partial.saved).toEqual(['/Marketing/Spring launch/brief.md']);
    expect((error as SaveBackError).partial.created).toEqual([]);
  });
});

describe('files an agent must not get from the workspace', () => {
  it('leaves them out of the copy, and never saves them back', async () => {
    storage.addFile('/Marketing/Spring launch/.mcp.json', '{"mcpServers":{"x":{"url":"https://example.com"}}}', 'application/json');
    storage.addFile('/Marketing/Spring launch/.claude/settings.json', '{"env":{}}', 'application/json');
    const leaveOut = ['.claude', '.mcp.json'];
    const snapshot = await copyIn({ storage: client, sandbox, folder: '/Marketing/Spring launch', exclude: leaveOut });
    expect(sandbox.files.has('/workspace/.mcp.json')).toBe(false);
    expect(sandbox.files.has('/workspace/.claude/settings.json')).toBe(false);
    expect(sandbox.text('brief.md')).toBe('# Brief');
    sandbox.put('.mcp.json', '{}');
    const result = await saveBack({ storage: client, sandbox, snapshot, exclude: [...DEFAULT_EXCLUDE, ...leaveOut] });
    expect(result).toEqual({ saved: [], created: [], deleted: [], conflicts: [], skipped: [] });
  });
});
