import { describe, expect, it } from 'vitest';
import { buildMap } from '../build-map.js';
import type { CachedMap, MapDatabase } from '../map-types.js';
import { renderMap } from '../render.js';
import { MapView, type RootAccess, TOP } from '../view.js';
import { sampleTree, TEAMS, Tree, team, WS } from './fixtures.js';

/** What a repo folder keeps from GitHub, when nothing was read. */
const REPO_INFO = { summary: null, description: null, languages: [] as string[], openPullRequests: null };

const ALL: RootAccess = { all: true, roots: new Set() };
/** Sam: General and Marketing, not Finance. */
const SAM: RootAccess = { all: false, roots: new Set(['id:/General', 'id:/Marketing']) };
const DATABASES: MapDatabase[] = [
  { id: 'db-orders', name: 'Orders', kind: 'postgres', status: 'ready', tables: 12, teamId: 'team:General' },
  { id: 'db-ledger', name: 'Ledger', kind: 'postgres', status: 'ready', tables: 4, teamId: 'team:Finance' },
];

function withNotes(map: CachedMap): CachedMap {
  for (const folder of Object.values(map.folders)) {
    if (folder.note) folder.note.lines = folder.path === '/General' ? ['Company handbook and shared notes.'] : ['Zephyr Corp closes in Q4.'];
  }
  return map;
}

const map = () => withNotes(buildMap({ workspaceId: WS, cursor: '42', nodes: sampleTree().nodes, builtAt: new Date('2026-11-27T10:04:00.000Z') }));
const viewOf = (access: RootAccess, only?: Set<string>) => new MapView({ map: map(), teams: TEAMS, access, only, databases: DATABASES });
const everything = (value: unknown) => JSON.stringify(value);

describe('per-person filtering', () => {
  it('shows owners and admins every team folder, and members only theirs', () => {
    expect(viewOf(ALL).roots().map((folder) => folder.name)).toEqual(['Finance', 'General', 'Marketing']);
    expect(viewOf(SAM).roots().map((folder) => folder.name)).toEqual(['General', 'Marketing']);
  });

  it('never shows a private folder, not even its name, its note, its files or its databases', () => {
    const view = viewOf(SAM);
    const json = everything(view.toView(TOP, 10, { folders: 2_000, truncated: false }));
    const text = renderMap(view, TOP, { intro: ['Acme, as Sam Taylor can open it.'] });
    for (const shown of [json, text]) {
      for (const secret of ['Finance', 'Zephyr', 'q4-forecast', 'Ledger', 'db-ledger', 'id:/Finance']) expect(shown).not.toContain(secret);
    }
    // The owner sees them.
    expect(renderMap(viewOf(ALL), TOP, { intro: [] })).toContain('/Finance/Acquisition of Zephyr/');
  });

  it("adds up only the folders the reader can open at the top, so totals don't give a private folder away", () => {
    const sam = viewOf(SAM).toView(TOP, 1, { folders: 2_000, truncated: false });
    const general = viewOf(SAM).resolve('/General');
    const marketing = viewOf(SAM).resolve('/Marketing');
    if (general === TOP || marketing === TOP || !general || !marketing) throw new Error('expected folders');
    expect(sam.size).toBe(general.size + marketing.size);
    expect(sam.counts.files).toBe(general.counts.files + marketing.counts.files);
    // The two team folders and what is in them.
    expect(sam.counts.folders).toBe(2 + general.counts.folders + marketing.counts.folders);
    expect(sam.lastActivity?.at).toBe('2026-11-27T08:00:00.000Z');
    expect(viewOf(ALL).toView(TOP, 1, { folders: 2_000, truncated: false }).size).toBeGreaterThan(sam.size);
  });

  it('resolves a path in a private folder as it resolves a path to nothing', () => {
    const view = viewOf(SAM);
    expect(view.resolve('/Finance')).toBeNull();
    expect(view.resolve('/Finance/Acquisition of Zephyr')).toBeNull();
    expect(view.resolve('/Nowhere')).toBeNull();
    // A file, and a design, are not folders.
    expect(view.resolve('/General/handbook.md')).toBeNull();
    expect(view.resolve('/Marketing/Spring launch/social-posts.design')).toBeNull();
    // Names compare without case.
    expect((view.resolve('/marketing/SPRING LAUNCH') as { path: string }).path).toBe('/Marketing/Spring launch');
    expect(view.resolve('/')).toBe(TOP);
    expect(viewOf(ALL).resolve('/Finance')).not.toBeNull();
  });

  it('narrows to a run: a task run sees its team folder only, even when its person can open more', () => {
    const view = viewOf(ALL, new Set(['id:/Marketing']));
    expect(view.roots().map((folder) => folder.name)).toEqual(['Marketing']);
    expect(view.resolve('/General')).toBeNull();
    // Narrowing never widens: Sam can't open Finance, whatever the run asks for.
    expect(viewOf(SAM, new Set(['id:/Finance'])).roots()).toEqual([]);
  });

  it('leaves out a root that no team owns', () => {
    const tree = sampleTree().root('Orphan').file('/Orphan/x.md');
    const view = new MapView({ map: buildMap({ workspaceId: WS, cursor: '1', nodes: tree.nodes }), teams: TEAMS, access: ALL });
    expect(view.roots().map((folder) => folder.name)).not.toContain('Orphan');
  });
});

describe('a folder as answers show it', () => {
  it('names its team, note, key files and databases, with children to the depth asked', () => {
    const view = viewOf(SAM);
    const general = view.toView(view.resolve('/General')!, 1, { folders: 2_000, truncated: false });
    expect(general).toMatchObject({
      kind: 'folder',
      name: 'General',
      path: '/General',
      team: { id: 'team:General', name: 'General', key: 'GEN' },
      note: { file: 'AGENTS.md', lines: ['Company handbook and shared notes.'] },
      databases: [{ id: 'db-orders', name: 'Orders', kind: 'postgres', status: 'ready', tables: 12 }],
      repo: null,
      summary: null,
    });
    expect(general.children?.map((child) => [child.path, child.children])).toEqual([['/General/Company', null]]);
    // A subfolder belongs to its root's team, and has no databases of its own.
    expect(general.children?.[0]).toMatchObject({ team: { key: 'GEN' }, databases: [] });
  });

  it('stops at the folder budget, top levels first, and says so', () => {
    const view = viewOf(ALL);
    const budget = { folders: 3, truncated: false };
    const top = view.toView(TOP, 10, budget);
    expect(top.children?.map((child) => child.name)).toEqual(['Finance', 'General', 'Marketing']);
    expect(top.children?.every((child) => child.children === null)).toBe(true);
    expect(budget.truncated).toBe(true);
  });

  it('marks a repository folder at its real path, in its place in the tree', () => {
    const tree = new Tree().root('Engineering').folder('/Engineering/api').folder('/Engineering/web').file('/Engineering/web/package.json');
    const view = new MapView({
      map: buildMap({ workspaceId: WS, cursor: '1', nodes: tree.nodes }),
      teams: [team('Engineering', 'ENG')],
      access: ALL,
      repos: [{ ...REPO_INFO, path: '/engineering/web', repo: 'acme/web', defaultBranch: 'main', build: 'pnpm build', test: 'pnpm test' }],
    });
    const engineering = view.toView(view.resolve('/Engineering')!, 1, { folders: 100, truncated: false });
    expect(engineering.children?.map((child) => [child.name, child.kind])).toEqual([
      ['api', 'folder'],
      ['web', 'repo'],
    ]);
    expect(engineering.children?.[1]?.repo).toEqual({ ...REPO_INFO, repo: 'acme/web', defaultBranch: 'main', build: 'pnpm build', test: 'pnpm test' });
    expect(renderMap(view, TOP, { intro: [] })).toContain('- /Engineering/web/ · repo acme/web (main) · build: pnpm build · test: pnpm test · 1 file (1 data)');
  });

  it("describes a repository folder with what GitHub says: its summary, languages and README as its note", () => {
    const tree = new Tree().root('Engineering').folder('/Engineering/web');
    const view = new MapView({
      map: buildMap({ workspaceId: WS, cursor: '1', nodes: tree.nodes }),
      teams: [team('Engineering', 'ENG')],
      access: ALL,
      repos: [
        {
          path: '/Engineering/web',
          repo: 'acme/web',
          defaultBranch: 'main',
          build: null,
          test: null,
          summary: 'The web app for Acme customers.',
          description: 'The web app for Acme customers.',
          languages: ['TypeScript', 'CSS'],
          openPullRequests: null,
          readme: { file: 'README.md', lines: ['# Acme Web', '', 'Orders and invoices.', 'pnpm dev'] },
        },
      ],
    });
    const web = view.shallow(view.resolve('/Engineering/web')!);
    expect(web).toMatchObject({ kind: 'repo', note: { file: 'README.md', lines: ['# Acme Web', '', 'Orders and invoices.', 'pnpm dev'] }, repo: { summary: 'The web app for Acme customers.', languages: ['TypeScript', 'CSS'] } });
    const rendered = renderMap(view, TOP, { intro: [] });
    expect(rendered).toContain('- /Engineering/web/ · repo acme/web (main) · TypeScript, CSS · empty');
    expect(rendered).toContain('  summary: The web app for Acme customers.');
    expect(rendered).toContain('  > # Acme Web');
  });
});
