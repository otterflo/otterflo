import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileCopies, MAX_COPIES, type ToolResult } from '../files.js';
import type { RunSandbox } from '../run-file.js';

/** A sandbox of its own, its working folder unsaved (a chat on Docker). */
function box() {
  const root = mkdtempSync(join(tmpdir(), 'otterflo-files-'));
  const sandbox: RunSandbox = { workspace: join(root, 'workspace'), scratch: join(root, 'home', 'scratch'), view: 'none', saved: 'none', folder: null, repos: [] };
  mkdirSync(sandbox.workspace, { recursive: true });
  mkdirSync(sandbox.scratch, { recursive: true });
  return { sandbox };
}

const saved = (path: string): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify({ path, version: 1, size: 1, created: true }) }] });

describe('save_file reads a sandbox file once, as itself', () => {
  it('runs two copies at once and queues the rest, so a script copying many is never refused for it', async () => {
    const { sandbox } = box();
    const waiting: Array<() => void> = [];
    let inFlight = 0;
    let most = 0;
    const copies = new FileCopies(
      sandbox,
      async (_tool, args) => {
        inFlight++;
        most = Math.max(most, inFlight);
        await new Promise<void>((resolve) => waiting.push(resolve));
        inFlight--;
        return saved(String(args.path));
      },
      () => true,
    );
    for (let i = 0; i < 5; i++) writeFileSync(join(sandbox.scratch, `chart-${i}.png`), Buffer.from([0x89, 0x50, 0x4e, 0x47, i]));
    const all = Array.from({ length: 5 }, (_, i) => copies.save({ from: join(sandbox.scratch, `chart-${i}.png`), to: `/General/chart-${i}.png` }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(waiting).toHaveLength(MAX_COPIES);
    while (waiting.length) {
      waiting.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const results = await Promise.all(all);
    expect(results.every((result) => !result.isError)).toBe(true);
    expect(most).toBe(MAX_COPIES);
  });

  it('never reads through a link at its name, nor a pipe, nor a file reached through a link out of its folders', async () => {
    const { sandbox } = box();
    const asked: string[] = [];
    const copies = new FileCopies(sandbox, async (_tool, args) => (asked.push(String(args.path)), saved(String(args.path))), () => true);
    writeFileSync(join(sandbox.scratch, 'real.csv'), 'month,total\n');
    symlinkSync(join(sandbox.scratch, 'real.csv'), join(sandbox.scratch, 'link.csv'));
    const link = await copies.save({ from: join(sandbox.scratch, 'link.csv'), to: '/General/a.csv' });
    expect(link).toMatchObject({ isError: true, text: `${join(sandbox.scratch, 'link.csv')} is a link: save the file it points to by its own path.` });
    // A pipe would block a plain open until someone writes to it: it is no file, said at once.
    execFileSync('mkfifo', [join(sandbox.scratch, 'pipe')]);
    const started = Date.now();
    const pipe = await copies.save({ from: join(sandbox.scratch, 'pipe'), to: '/General/pipe.txt' });
    expect(pipe).toMatchObject({ isError: true, text: `${join(sandbox.scratch, 'pipe')} is not a file.` });
    expect(Date.now() - started).toBeLessThan(2_000);
    // A folder in scratch that is a link to one outside every folder a copy may use (as the
    // runner's /etc/otterflo/run is): its files are outside.
    symlinkSync('/etc', join(sandbox.scratch, 'elsewhere'));
    const out = await copies.save({ from: join(sandbox.scratch, 'elsewhere', 'hosts'), to: '/General/hosts.txt' });
    expect(out).toMatchObject({ isError: true });
    expect(out.text).toMatch(/^save_file saves files from your working folder/);
    expect(asked).toEqual([]);
    // The real file, by its own path, saves.
    expect(await copies.save({ from: join(sandbox.scratch, 'real.csv'), to: '/General/a.csv' })).toMatchObject({ isError: false });
    expect(asked).toEqual(['/General/a.csv']);
  });
});

describe('fetch_file into a repo checkout', () => {
  // contracts/builtin-agent.md, "Files in and out": a checkout is git's, never saved as versions.
  it('copies into a checkout below a saved working folder, and still never elsewhere there', async () => {
    const root = mkdtempSync(join(tmpdir(), 'otterflo-files-'));
    const workspace = join(root, 'workspace');
    const checkout = join(workspace, 'app');
    const sandbox: RunSandbox = {
      workspace,
      scratch: join(root, 'home', 'scratch'),
      view: 'folder',
      saved: 'folder',
      folder: '/Engineering',
      repos: [{ path: checkout, repo: 'acme/app', branch: 'otterflo/DEV-12-fix-login', base: 'main', branchMade: true, sparse: false, pushRule: 'allowed' }],
    };
    mkdirSync(checkout, { recursive: true });
    mkdirSync(sandbox.scratch, { recursive: true });
    const logo = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const copies = new FileCopies(
      sandbox,
      async (_tool, args) => ({ content: [{ type: 'text', text: JSON.stringify({ path: args.path, version: 3, contentBase64: logo.toString('base64') }) }] }),
      () => true,
    );
    const into = await copies.fetch({ from: '/Brand/logo.png', to: 'app/public/' });
    expect(into.isError).toBe(false);
    expect(execFileSync('cat', [join(checkout, 'public', 'logo.png')])).toEqual(logo);
    const elsewhere = await copies.fetch({ from: '/Brand/logo.png', to: 'public/logo.png' });
    expect(elsewhere.isError).toBe(true);
    expect(elsewhere.text).toContain('is saved to the workspace: fetch the file into');
  });
});
