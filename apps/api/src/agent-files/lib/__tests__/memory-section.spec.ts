import { describe, expect, it } from 'vitest';
import { pickWithinBudget, type LoadFact, type LoadGroup } from '../../../memory/lib/load.js';
import { BUDGETS, type CompileInput, compileAgentFiles, compileGuide, FILE_CHARS, instructionSections, MAP_PATH, MARKER } from '../compile.js';
import { NO_INSTRUCTIONS } from '../instructions.js';
import { type LoadedMemories, MEMORY_CLAUDE_LINE, MEMORY_FILES_LINE, MEMORY_PATH, memoryFile, memorySection } from '../memory-section.js';

const TODAY = new Date('2026-12-08T12:00:00Z');
const groups: LoadGroup[] = [
  { fileKey: 'fern', heading: 'Fernway', scope: 'team' },
  { fileKey: 'spring', heading: 'Fernway · Spring launch', scope: 'project' },
  { fileKey: 'ws', heading: 'Acme Studio', scope: 'workspace' },
  { fileKey: 'me', heading: 'Just for you', scope: 'personal' },
];
const fact = (id: string, fileKey: string, scope: LoadFact['scope'], text: string, since = '2026-12-01', confirmed = false, match = 0): LoadFact => ({ id, text, since, confirmed, fileKey, scope, match });
const facts: LoadFact[] = [
  fact('m_7q2x9k4d1w', 'fern', 'team', 'Launch day is December 29, 2026.', '2026-12-08', false, 0.4),
  fact('m_8f3k2q9x0a', 'fern', 'team', 'Dana Brooks reviews on Fridays; send her reviews by Thursday noon.', '2026-11-20', true),
  fact('m_2c7w5n1r8e', 'spring', 'project', 'Jordan Carter approves anything public before it goes out.', '2026-11-04', true),
  fact('m_1r4v6n8c2t', 'ws', 'workspace', 'Acme Studio invoices client work on the 1st of each month.', '2026-10-01', true),
  fact('m_4hd8s0v3ka', 'me', 'personal', 'Alex wants weekly updates as three bullets, no tables.', '2026-12-02'),
];
const loaded = (over: Partial<LoadedMemories> = {}, list = facts, budget?: number): LoadedMemories => ({ groups, picked: pickWithinBudget(list, TODAY, budget), where: null, file: null, ...over });

const MAP = '# Workspace map\n\nAcme Studio, as Alex Morgan can open it.\n\n- /Fernway/ · team Fernway (FERN)\n';
const input = (over: Partial<CompileInput> = {}): CompileInput => ({
  workspaceName: 'Acme Studio',
  for: { kind: 'run', personName: 'Alex Morgan', agentName: 'Claude Code', run: 'chat', folder: null },
  access: 'You are Alex Morgan, an owner.',
  instructions: NO_INSTRUCTIONS,
  map: MAP,
  ...over,
});
const fileOf = (files: Array<{ path: string; content: string }>, path: string) => files.find((file) => file.path === path)?.content ?? '';
const headings = (text: string) => text.split('\n').filter((line) => /^#{1,3} /.test(line));

describe('memorySection', () => {
  it("is the spec's section: intro, each file's facts newest first, ids, confirmed", () => {
    const text = memorySection(loaded())!;
    expect(headings(text)).toEqual(['## What Otterflo remembers', '### Fernway', '### Fernway · Spring launch', '### Acme Studio', '### Just for you']);
    expect(text).toContain('Never edit a MEMORY.md file.');
    expect(text).toContain('### Fernway\n- Launch day is December 29, 2026. (since 2026-12-08) [m_7q2x9k4d1w]\n- Dana Brooks reviews on Fridays; send her reviews by Thursday noon. (since 2026-11-20, confirmed) [m_8f3k2q9x0a]');
    expect(text).not.toContain('more in these places');
  });

  it('says how many more there are when the budget leaves some out', () => {
    const many = Array.from({ length: 120 }, (_, i) => fact(`m_${String(i).padStart(10, '0')}`, 'fern', 'team', `Fact number ${i} about the launch that is long enough to count for something.`));
    const text = memorySection(loaded({}, many, 2_000))!;
    expect(text).toMatch(/\n\d+ more in these places: recall finds them\.\n$/);
  });

  it('cuts the lowest-scored facts first to fit, counting them as more', () => {
    const full = memorySection(loaded())!;
    const cut = memorySection(loaded(), full.length - 30)!;
    expect(cut.length).toBeLessThanOrEqual(full.length - 30);
    expect(cut).toContain('1 more in these places');
    // The best (a match, and confirmed ones) stay.
    expect(cut).toContain('Launch day is December 29, 2026.');
    expect(memorySection(loaded(), 50)).toBeNull();
  });

  it("adds a device's line saying where the memory files are, and is null with nothing to load", () => {
    expect(memorySection(loaded({ where: MEMORY_FILES_LINE }))!.trimEnd().endsWith(MEMORY_FILES_LINE)).toBe(true);
    expect(memorySection(loaded({}, []))).toBeNull();
    expect(memorySection(null)).toBeNull();
  });

  it("makes the generated MEMORY.md from the workspace's file, under the marker", () => {
    expect(memoryFile(loaded({ file: '﻿# What Otterflo remembers\n\n- A fact.' }), MARKER)).toEqual({ path: MEMORY_PATH, content: `${MARKER}\n# What Otterflo remembers\n\n- A fact.\n` });
    expect(memoryFile(loaded({ file: '  \n' }), MARKER)).toBeNull();
    expect(memoryFile(null, MARKER)).toBeNull();
  });
});

describe('compileAgentFiles with memories', () => {
  it('puts What Otterflo remembers after the instructions and before the map, adds MEMORY.md and the CLAUDE.md line', () => {
    const files = compileAgentFiles(input({ instructions: { workspace: 'Write in American English.', teams: [], personal: 'Call me Alex.' }, memories: loaded({ file: '# What Otterflo remembers\n\n- A fact.\n' }) }));
    const agents = fileOf(files, 'AGENTS.md');
    expect(headings(agents).filter((line) => line.startsWith('## '))).toEqual([
      '## How this folder works',
      '## Use Otterflo for the work',
      '## Your access',
      '## Instructions for every agent',
      '## Your own instructions',
      '## What Otterflo remembers',
      '## The workspace map',
    ]);
    expect(files.map((file) => file.path)).toEqual(['AGENTS.md', 'CLAUDE.md', MEMORY_PATH]);
    expect(fileOf(files, 'CLAUDE.md')).toContain(MEMORY_CLAUDE_LINE);
  });

  it('has no section, no MEMORY.md and no line while memory is off', () => {
    const files = compileAgentFiles(input({ memories: null }));
    expect(fileOf(files, 'AGENTS.md')).not.toContain('What Otterflo remembers');
    expect(files.map((file) => file.path)).toEqual(['AGENTS.md', 'CLAUDE.md']);
    expect(fileOf(files, 'CLAUDE.md')).not.toContain('remember');
  });

  it('moves the map out first, then cuts memories to fit, never the instructions', () => {
    const big = (word: string, lines: number) => Array.from({ length: lines }, (_, i) => `Line ${i}: ${word.repeat(60)}`).join('\n');
    const instructions = {
      workspace: big('w', 120),
      teams: ['General', 'Fernway', 'Coppervale', 'Studio'].map((name, i) => ({ teamId: `t${i}`, name, path: `/${name}/AGENTS.md`, content: big('t', 60) })),
      personal: big('p', 60),
    };
    const many = Array.from({ length: 80 }, (_, i) => fact(`m_${String(i).padStart(10, '0')}`, 'fern', 'team', `Fact ${i}: ${'x'.repeat(60)}`));
    const map = `# Workspace map\n\n${big('m', 120)}`;
    const files = compileAgentFiles(input({ instructions, map, memories: loaded({}, many) }));
    const agents = fileOf(files, 'AGENTS.md');
    expect(agents.length).toBeLessThanOrEqual(FILE_CHARS);
    expect(files.map((file) => file.path)).toContain(MAP_PATH);
    expect(agents).toContain('## Instructions for every agent');
    expect(agents).toContain('## Your own instructions');
    expect(agents).toContain('## What Otterflo remembers');
    expect(agents).toMatch(/\d+ more in these places: recall finds them\./);
    expect(BUDGETS.memories).toBeGreaterThan(6_000);
  });
});

describe("the built-in agent's guide", () => {
  const layers = { ...NO_INSTRUCTIONS, workspace: 'Write in American English.', personal: 'Call me Alex.' };

  it('ends with memory\'s own section, the same text AGENTS.md carries', () => {
    const guide = compileGuide(layers, loaded())!;
    expect(headings(guide).filter((line) => line.startsWith('## '))).toEqual(['## Instructions for every agent', '## Your own instructions', '## What Otterflo remembers']);
    expect(guide.startsWith(`${instructionSections(layers).join('\n\n')}\n\n## What Otterflo remembers`)).toBe(true);
    const agents = fileOf(compileAgentFiles(input({ instructions: layers, memories: loaded() })), 'AGENTS.md');
    expect(agents).toContain(memorySection(loaded(), BUDGETS.memories)!.trim());
    expect(guide).toContain(memorySection(loaded(), BUDGETS.memories)!.trim());
  });

  it('is memory alone without instructions, and null with neither', () => {
    expect(compileGuide(NO_INSTRUCTIONS, loaded())).toBe(`${memorySection(loaded(), BUDGETS.memories)!.trim()}\n`);
    expect(compileGuide(NO_INSTRUCTIONS, null)).toBeNull();
    expect(compileGuide(layers)).toBe(`${instructionSections(layers).join('\n\n')}\n`);
  });
});
