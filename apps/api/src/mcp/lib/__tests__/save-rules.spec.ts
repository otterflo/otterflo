import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { teamFileRefusal } from '../../../instructions/lib/team-file.js';
import { holdsIconLine, keepIcon } from '../../../item-icons/lib/keep-icon.js';
import { memoryFileRefusal, projectFileRefusal } from '../../../memory/lib/memory-file-guard.js';
import { isMemoryFileName } from '../../../memory/lib/memory-scope.js';
import type { StorageSession } from '../../../storage/services/storage-public.client.js';
import { nameKey } from '../../../common/lib/name-key.js';
import { WorkspaceFiles } from '../workspace-files.js';

// The cases every way a run saves reads in its tests (crates/otterflo-save-rules/testdata/save-rules.json): the rules
// themselves, the runner's copy mode and the workspace view's save-back, in Rust. Here the API's own file tools read
// them: write_file refuses what a run's save-back keeps out for the same reason, and keeps an icon line as a save-back
// does, so neither side can drift.
interface Case {
  path: string;
  before: string | null;
  after: string | null;
  run: { saved?: string; iconKept?: boolean; skipped?: string; deleted?: boolean; ignored?: boolean };
  api?: 'refused' | 'allowed';
}

const shared = JSON.parse(readFileSync(new URL('../../../../../../crates/otterflo-save-rules/testdata/save-rules.json', import.meta.url), 'utf8')) as {
  workspace: Record<string, string>;
  cases: Case[];
};

/** What the workspace holds before the run: its files, each case's `before`, and every folder above them. */
function before(): Map<string, { path: string; kind: 'file' | 'folder' }> {
  const nodes = new Map<string, { path: string; kind: 'file' | 'folder' }>();
  const files = [...Object.keys(shared.workspace), ...shared.cases.filter((one) => one.before !== null).map((one) => one.path)];
  for (const path of files) {
    const names = path.split('/').filter(Boolean);
    for (let i = 1; i < names.length; i++) {
      const folder = `/${names.slice(0, i).join('/')}`;
      nodes.set(nameKey(folder), { path: folder, kind: 'folder' });
    }
    nodes.set(nameKey(path), { path, kind: 'file' });
  }
  return nodes;
}

const nodes = before();

/** A storage session that resolves only, comparing names by their key as storage does. Nothing is ever written. */
const session = {
  resolve: async (path: string) => {
    const node = nodes.get(nameKey(path));
    return node ? { id: `node-${node.path}`, kind: node.kind, path: node.path, name: node.path.split('/').at(-1), version: 1 } : null;
  },
} as unknown as StorageSession;

const isFile = async (path: string) => nodes.get(nameKey(path))?.kind === 'file';
const byPath = (cases: Case[]) => cases.map((one) => [one.path, one] as const);

describe("an agent's write_file decides as a run's save-back does (crates/otterflo-save-rules)", () => {
  const files = new WorkspaceFiles(session);
  const refused = shared.cases.filter((one) => one.api === 'refused');
  const allowed = shared.cases.filter((one) => one.api === 'allowed');

  it('has the shared cases', () => {
    expect(shared.cases.length).toBeGreaterThanOrEqual(30);
    expect(refused.length).toBeGreaterThanOrEqual(10);
    expect(allowed.length).toBeGreaterThanOrEqual(15);
  });

  it.each(byPath(refused))('refuses %s, which a run never saves', async (_path, one) => {
    expect(one.run.skipped, 'a run keeps it out too').toBeDefined();
    await expect(files.checkWrite(one.path)).rejects.toThrow();
    // For the reason the run gives.
    const why = one.run.skipped!;
    if (/^A team's (AGENTS|CLAUDE|CLAUDE\.local)\.md /.test(why)) expect(teamFileRefusal(one.path)).not.toBeNull();
    if (why.includes('is what Otterflo remembers for')) {
      expect(isMemoryFileName(one.path.split('/').at(-1)!)).toBe(true);
      expect(await memoryFileRefusal(one.path, (folder) => isFile(`${folder}/project.md`))).not.toBeNull();
    }
    if (why.includes('holds a MEMORY.md, so a project.md there')) expect(await projectFileRefusal(one.path, isFile)).not.toBeNull();
  });

  it.each(byPath(allowed))('lets an agent write %s', async (_path, one) => {
    await expect(files.checkWrite(one.path)).resolves.toBeUndefined();
    expect(teamFileRefusal(one.path)).toBeNull();
    // Build output a sandbox never saves is the agent's to write here: it asked for it by name.
    if (one.run.ignored) return;
    expect(one.run.saved, 'a run saves it').toBeDefined();
    const written = holdsIconLine(one.path) ? keepIcon(one.before, one.after!) : { text: one.after!, kept: false };
    expect(written.text).toBe(one.run.saved);
    expect(written.kept).toBe(one.run.iconKept === true);
  });
});
