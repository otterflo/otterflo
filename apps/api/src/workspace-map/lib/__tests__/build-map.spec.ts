import { describe, expect, it } from 'vitest';
import { buildMap, byName, fileTypeOf, keyFilesOf, noteLines, noteTargets } from '../build-map.js';
import { sampleTree, Tree, WS } from './fixtures.js';

const built = (tree: Tree, maxFolders?: number) => buildMap({ workspaceId: WS, cursor: '42', nodes: tree.nodes, builtAt: new Date('2026-11-27T10:04:00.000Z'), maxFolders });
const folderAt = (map: ReturnType<typeof built>, path: string) => Object.values(map.folders).find((folder) => folder.path === path)!;

describe('building the map from the storage tree', () => {
  it('keeps the tree in its real order: folders by name, as storage sorts a folder', () => {
    const tree = new Tree().root('zeta').root('Alpha').root('beta').folder('/Alpha/b').folder('/Alpha/C').folder('/Alpha/a');
    const map = built(tree);
    expect(map.roots.map((id) => map.folders[id]!.name)).toEqual(['Alpha', 'beta', 'zeta']);
    expect(folderAt(map, '/Alpha').children.map((id) => map.folders[id]!.name)).toEqual(['a', 'b', 'C']);
    expect(map).toMatchObject({ format: 1, workspaceId: WS, cursor: '42', builtAt: '2026-11-27T10:04:00.000Z', omittedFolders: 0 });
  });

  it('counts a folder holding design.json as one design, and a plain folder as a folder', () => {
    const tree = new Tree()
      .root('Marketing')
      .folder('/Marketing/Social posts')
      .file('/Marketing/Social posts/Design.json', 50)
      .file('/Marketing/Social posts/index.html', 400)
      .folder('/Marketing/Social posts/artboards')
      .file('/Marketing/Social posts/artboards/instagram-post.html', 900)
      .folder('/Marketing/Plans')
      .file('/Marketing/Plans/notes.md', 100);
    const map = built(tree);
    expect(folderAt(map, '/Marketing').counts).toMatchObject({ folders: 1, files: 1, designs: 1 });
    expect(folderAt(map, '/Marketing/Social posts')).toBeUndefined();
    expect(folderAt(map, '/Marketing').size).toBe(50 + 400 + 900 + 100);
  });

  it('counts everything below a folder by type, with sizes and the newest change', () => {
    const map = built(sampleTree());
    const marketing = folderAt(map, '/Marketing');
    // A design counts once, not as folders and files; its bytes count in the size.
    expect(marketing.counts).toEqual({ folders: 2, files: 3, documents: 1, tasks: 1, designs: 1, code: 0, data: 1, images: 0, media: 0, other: 0 });
    // Files: project.md, the task and budget.csv; the design's files count only in the size.
    expect(marketing.size).toBe(200 + 100 + 50 + 900 + 700);
    expect(marketing.lastActivity).toEqual({ at: '2026-11-27T08:00:00.000Z', by: 'Alex Morgan' });
    const general = folderAt(map, '/General');
    expect(general.counts).toMatchObject({ folders: 1, files: 4, documents: 3, images: 1 });
    // The design folder is no folder of the map; tasks/ is.
    expect(folderAt(map, '/Marketing/Spring launch').children.map((id) => map.folders[id]!.name)).toEqual(['tasks']);
    expect(Object.values(map.folders).some((folder) => folder.path.includes('.design'))).toBe(false);
  });

  it('marks projects, names each folder note, and lists key files', () => {
    const map = built(sampleTree());
    expect(folderAt(map, '/Marketing/Spring launch').project).toBe(true);
    expect(folderAt(map, '/Marketing').project).toBe(false);
    expect(folderAt(map, '/General').note).toEqual({ file: 'AGENTS.md', nodeId: 'id:/General/AGENTS.md', version: 1, lines: [] });
    expect(folderAt(map, '/Finance/Acquisition of Zephyr').note?.file).toBe('README.md');
    expect(folderAt(map, '/Marketing').note).toBeNull();
    // Notes first, then the newest other files.
    expect(folderAt(map, '/General').keyFiles.map((file) => file.name)).toEqual(['AGENTS.md', 'handbook.md', 'logo.png']);
    expect(noteTargets(map).map((folder) => folder.path)).toEqual(['/General', '/Finance/Acquisition of Zephyr']);
  });

  it('prefers AGENTS.md to README.md, and ranks notes, project.md and manifests before other files', () => {
    const tree = new Tree()
      .root('Dev')
      .file('/Dev/zeta.ts', 1, '2026-11-27T00:00:00.000Z')
      .file('/Dev/package.json')
      .file('/Dev/README.md')
      .file('/Dev/agents.md')
      .file('/Dev/Makefile')
      .file('/Dev/old.txt', 1, '2026-01-01T00:00:00.000Z');
    const dev = folderAt(built(tree), '/Dev');
    expect(dev.note?.file).toBe('agents.md');
    expect(dev.keyFiles.map((file) => file.name)).toEqual(['agents.md', 'README.md', 'package.json', 'Makefile', 'zeta.ts', 'old.txt']);
    expect(keyFilesOf(tree.nodes.filter((node) => node.kind === 'file'), 2).map((file) => file.name)).toEqual(['agents.md', 'README.md']);
  });

  it('keeps the shallowest folders past the limit; the rest still count', () => {
    const tree = new Tree().root('A').folder('/A/one').folder('/A/two').folder('/A/one/deep').file('/A/one/deep/x.md');
    const map = built(tree, 3);
    expect(Object.values(map.folders).map((folder) => folder.path).sort()).toEqual(['/A', '/A/one', '/A/two']);
    expect(folderAt(map, '/A/one').children).toEqual([]);
    expect(folderAt(map, '/A').counts).toMatchObject({ folders: 3, files: 1 });
    expect(map.omittedFolders).toBe(1);
  });

  it('names who changed a file, an agent for its person', () => {
    const tree = new Tree().root('A').file('/A/x.md', 1, '2026-11-27T00:00:00.000Z', { updatedBy: { userId: 'u', name: 'Sam Taylor', agent: { id: 'claude-code', name: 'Claude Code' } } });
    expect(folderAt(built(tree), '/A').lastActivity).toEqual({ at: '2026-11-27T00:00:00.000Z', by: 'Claude Code for Sam Taylor' });
    expect(folderAt(built(new Tree().root('Empty')), '/Empty').lastActivity).toBeNull();
  });
});

describe('file types', () => {
  it('takes the first type that fits', () => {
    const type = (path: string, mediaType: string | null = null) => fileTypeOf({ path, name: path.split('/').at(-1)!, mediaType });
    expect(type('/Marketing/tasks/MKT-3 Plan.md')).toBe('tasks');
    expect(type('/General/notes.md')).toBe('documents');
    expect(type('/General/scan', 'image/jpeg')).toBe('images');
    expect(type('/General/logo.svg')).toBe('images');
    expect(type('/General/call.mp4')).toBe('media');
    expect(type('/General/orders.csv')).toBe('data');
    expect(type('/Dev/main.rs')).toBe('code');
    expect(type('/Dev/Dockerfile')).toBe('code');
    expect(type('/General/archive.zip')).toBe('other');
  });
});

describe('folder notes', () => {
  it('skips front matter, comments and blank lines, and cuts long lines', () => {
    const text = ['---', 'title: x', '---', '', '<!-- hidden', 'still hidden -->', '# Finance', '', 'Close the books.', 'x'.repeat(300)].join('\r\n');
    const lines = noteLines(text);
    expect(lines.slice(0, 2)).toEqual(['# Finance', 'Close the books.']);
    expect([...lines[2]!].length).toBe(200);
    expect(lines[2]!.endsWith('…')).toBe(true);
  });

  it('keeps at most the first lines and characters it is asked for', () => {
    const text = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join('\n');
    expect(noteLines(text)).toHaveLength(20);
    expect(noteLines(text, 3)).toEqual(['Line 1', 'Line 2', 'Line 3']);
    expect(noteLines('a'.repeat(150) + '\n' + 'b'.repeat(150), 20, 200)).toHaveLength(1);
    // A heading that only repeats the folder's name says nothing; another heading stays.
    expect(noteLines('# Development\n\nThe store’s code\n## Setup', 20, 2000, 'development')).toEqual(['The store’s code', '## Setup']);
    expect(noteLines('\uFEFF<!-- only a comment -->\n\n')).toEqual([]);
  });
});

describe('order', () => {
  it('compares folded names, then the name, then the id', () => {
    const sorted = [
      { name: 'b', id: '1' },
      { name: 'B', id: '2' },
      { name: 'a', id: '3' },
      { name: 'b', id: '0' },
    ].sort(byName);
    expect(sorted.map((item) => `${item.name}${item.id}`)).toEqual(['a3', 'B2', 'b0', 'b1']);
  });
});
