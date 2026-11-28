import { describe, expect, it } from 'vitest';
import { buildMap } from '../build-map.js';
import { countsText, INLINE_MAP_CHARS, renderMap, sizeText } from '../render.js';
import { emptyCounts } from '../map-types.js';
import { MapView, TOP } from '../view.js';
import { sampleTree, TEAMS, Tree, team, WS } from './fixtures.js';

const ALL = { all: true, roots: new Set<string>() };

function sampleView() {
  const map = buildMap({ workspaceId: WS, cursor: '42', nodes: sampleTree().nodes, builtAt: new Date('2026-11-27T10:04:00.000Z') });
  for (const folder of Object.values(map.folders)) if (folder.note) folder.note.lines = ['First line.', 'Second line.', 'Third line.', 'Fourth line.'];
  return new MapView({ map, teams: TEAMS, access: ALL, databases: [{ id: 'db', name: 'Orders', kind: 'postgres', status: 'untested', tables: 0, teamId: 'team:General' }] });
}

/** A team folder with `teams` folders, each with `deep` folders, each with a note. */
function bigView(folders: number, deep: number) {
  const tree = new Tree().root('Big');
  for (let i = 0; i < folders; i++) {
    const name = `/Big/Folder ${String(i).padStart(3, '0')}`;
    tree.folder(name).file(`${name}/README.md`, 2_000);
    for (let j = 0; j < deep; j++) tree.folder(`${name}/Sub ${j}`).file(`${name}/Sub ${j}/notes.md`);
  }
  const map = buildMap({ workspaceId: WS, cursor: '1', nodes: tree.nodes });
  for (const folder of Object.values(map.folders)) if (folder.note) folder.note.lines = ['A note line that takes some room in the map, as notes do.'];
  return new MapView({ map, teams: [team('Big', 'BIG')], access: ALL });
}

describe('the inline map', () => {
  it('writes the tree in order, each folder with its note, key files and databases', () => {
    const text = renderMap(sampleView(), TOP, { intro: ['Acme, as Alex Morgan can open it, at 2026-11-27 10:04 UTC.'] });
    expect(text).toBe(
      [
        '# Workspace map',
        '',
        'Acme, as Alex Morgan can open it, at 2026-11-27 10:04 UTC.',
        '',
        'Everything here: 9 files (5 documents, 1 task, 2 data, 1 image), 7 folders, 1 design · 19 KB · changed 2026-11-27',
        '',
        '- /Finance/ · team Finance (FIN) · 2 files (1 document, 1 data), 1 folder · 9.1 KB · changed 2026-11-21',
        '  key files: q4-forecast.xlsx',
        '  - /Finance/Acquisition of Zephyr/ · 1 file (1 document) · 300 B · changed 2026-11-21',
        '    > First line.',
        '    > Second line.',
        '    > Third line. (README.md)',
        '    key files: README.md',
        '- /General/ · team General (GEN) · 4 files (3 documents, 1 image), 1 folder · 7.5 KB · changed 2026-11-22',
        '  > First line.',
        '  > Second line.',
        '  > Third line. (AGENTS.md)',
        '  key files: AGENTS.md, handbook.md, logo.png',
        '  databases: Orders (postgres, 0 tables, untested)',
        '  - /General/Company/ · 1 file (1 document) · 400 B · changed 2026-11-21',
        '    key files: brand.md',
        '- /Marketing/ · team Marketing (MKT) · 3 files (1 document, 1 task, 1 data), 2 folders, 1 design · 1.9 KB · changed 2026-11-27',
        '  key files: budget.csv',
        '  - /Marketing/Spring launch/ · project · 2 files (1 document, 1 task), 1 folder, 1 design · 1.2 KB · changed 2026-11-27',
        '    key files: project.md',
        '    - /Marketing/Spring launch/tasks/ · 1 file (1 task) · 100 B · changed 2026-11-26',
        '      key files: MKT-1 Draft the brief.md',
        '',
      ].join('\n'),
    );
  });

  it('starts at a folder when asked, and stops at the depth asked', () => {
    const text = renderMap(sampleView(), sampleView().resolve('/Marketing')!, { intro: ['Marketing.'], depth: 1 });
    expect(text).toContain('- /Marketing/ · team Marketing (MKT)');
    expect(text).toContain('  - /Marketing/Spring launch/ · project');
    expect(text).not.toContain('/Marketing/Spring launch/tasks/');
    expect(text).toContain('    - … 1 more folder (1 file)');
    expect(text).not.toContain('/General/');
  });

  it('stays under the size cap, top levels first, and summarizes what is left out', () => {
    const view = bigView(120, 4);
    const text = renderMap(view, TOP, { intro: ['Acme.'] });
    expect(text.length).toBeLessThanOrEqual(INLINE_MAP_CHARS);
    // The team folder and its first level come before anything deeper.
    expect(text).toContain('- /Big/ · team Big (BIG)');
    expect(text).toContain('  - /Big/Folder 000/');
    expect(text).not.toContain('/Sub 0/');
    // What didn't fit is one line under its parent.
    expect(text).toMatch(/\n {2}- … \d+ more folders \(\d+ files\)\n/);
    const shown = (text.match(/^ {2}- \/Big\/Folder/gm) ?? []).length;
    expect(shown).toBeGreaterThan(10);
    expect(text).toContain(`  - … ${120 - shown} more folders (${(120 - shown) * 5} files)`);
  });

  it('gives a level whole blocks when it can, and first lines when it must', () => {
    // Few folders: every one with its note.
    const small = renderMap(bigView(5, 1), TOP, { intro: [] });
    expect((small.match(/> A note line/g) ?? []).length).toBe(5);
    expect(small).toContain('/Big/Folder 000/Sub 0/');
    // Many folders: the first ones get their notes as room allows, the rest a line each.
    const many = renderMap(bigView(60, 1), TOP, { intro: [], maxChars: 8_000 });
    expect(many.length).toBeLessThanOrEqual(8_000);
    expect((many.match(/^ {2}- \/Big\/Folder/gm) ?? []).length).toBe(60);
    const notes = (many.match(/> A note line/g) ?? []).length;
    expect(notes).toBeGreaterThan(0);
    expect(notes).toBeLessThan(60);
  });

  it('says so when there is nothing to open, or an empty folder', () => {
    const none = new MapView({ map: buildMap({ workspaceId: WS, cursor: '1', nodes: sampleTree().nodes }), teams: TEAMS, access: { all: false, roots: new Set() } });
    expect(renderMap(none, TOP, { intro: [] })).toContain('No folders here that you can open.');
    const empty = new MapView({ map: buildMap({ workspaceId: WS, cursor: '1', nodes: new Tree().root('General').nodes }), teams: TEAMS, access: ALL });
    expect(renderMap(empty, TOP, { intro: [] })).toContain('- /General/ · team General (GEN) · empty');
  });
});

describe('counts and sizes as text', () => {
  it('leaves out zero counts', () => {
    expect(countsText(emptyCounts())).toBe('empty');
    expect(countsText({ ...emptyCounts(), files: 2, documents: 1, code: 1, folders: 1 })).toBe('2 files (1 document, 1 code), 1 folder');
    expect(countsText({ ...emptyCounts(), designs: 2 })).toBe('2 designs');
    expect(countsText({ ...emptyCounts(), files: 1_200, images: 1_200 })).toBe('1,200 files (1,200 images)');
  });

  it('rounds sizes', () => {
    expect([sizeText(12), sizeText(1_536), sizeText(300 * 1024), sizeText(1.25 * 1024 * 1024), sizeText(3 * 1024 ** 3)]).toEqual(['12 B', '1.5 KB', '300 KB', '1.3 MB', '3 GB']);
  });
});
