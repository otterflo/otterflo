import { describe, expect, it } from 'vitest';
import type { ChangeEvent } from '../changes.js';
import { changeSuggestions, rankSuggestions, stillThere, type LiveFile, type Suggestion } from '../suggestions.js';

const GENERAL = '11111111-1111-4111-8111-111111111111';
const CASEY_FILES = '33333333-3333-4333-8333-333333333333';
const ALEX_FILES = '44444444-4444-4444-8444-444444444444';
const ALEX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CASEY = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const RUN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const node = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-12-06T12:00:00.000Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3600_000).toISOString();
const ALEX_DIRECT = { userId: ALEX, name: 'Alex Morgan', agent: null, runId: null, device: null };
const CLAUDE_FOR_ALEX = { userId: ALEX, name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' }, runId: RUN, device: null };
const SAM_DIRECT = { userId: SAM, name: 'Sam Taylor', agent: null, runId: null, device: null };

function event(seq: number, patch: Partial<ChangeEvent> & { node?: number }): ChangeEvent {
  const { node: n = 1, ...rest } = patch;
  return {
    seq,
    nodeId: node(n),
    rootId: GENERAL,
    fromRootId: null,
    parentId: GENERAL,
    kind: 'update',
    nodeKind: 'file',
    name: `file-${n}.md`,
    path: `/General/file-${n}.md`,
    version: 2,
    size: 10,
    mediaType: 'text/markdown',
    by: SAM_DIRECT,
    at: hoursAgo(1),
    ...rest,
  };
}

const personRoots = new Map([
  [CASEY_FILES, CASEY],
  [ALEX_FILES, ALEX],
]);
const suggest = (visible: ChangeEvent[], reviewed: Record<string, number> = {}) =>
  changeSuggestions(visible, { userId: ALEX, personRoots, reviewed: (nodeId) => reviewed[nodeId] ?? null, now: NOW });

describe('changeSuggestions', () => {
  it("suggests a file an agent changed for the person while its newest version waits for their Keep", () => {
    const visible = [event(3, { node: 1, version: 4, by: CLAUDE_FOR_ALEX, at: hoursAgo(2) })];
    expect(suggest(visible)).toEqual([
      {
        nodeId: node(1),
        rootId: GENERAL,
        name: 'file-1.md',
        path: '/General/file-1.md',
        nodeKind: 'file',
        mediaType: 'text/markdown',
        version: 4,
        reason: 'agent_changed',
        at: hoursAgo(2),
        by: { userId: ALEX, name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' } },
        runId: RUN,
      },
    ]);
    // Kept (or rewound) at that version or later: nothing waits.
    expect(suggest(visible, { [node(1)]: 4 })).toEqual([]);
    expect(suggest(visible, { [node(1)]: 3 }).map((each) => each.reason)).toEqual(['agent_changed']);
  });

  it('leaves out what setup put there, until somebody changes it', () => {
    const setup = { ...CLAUDE_FOR_ALEX, agent: { id: 'otterflo', name: 'Otterflo' }, runId: null };
    const made = event(1, { node: 1, kind: 'create', version: 1, by: setup });
    expect(suggest([made])).toEqual([]);
    expect(suggest([event(2, { node: 1, by: { ...setup, runId: RUN } }), made])).toMatchObject([{ nodeId: node(1), reason: 'agent_changed' }]);
    expect(suggest([event(2, { node: 1, by: ALEX_DIRECT }), made])).toMatchObject([{ nodeId: node(1), reason: 'edited' }]);
  });

  it("doesn't call it an agent's change once someone changed the file after it, nor an agent's for someone else", () => {
    const visible = [event(4, { node: 1, by: SAM_DIRECT }), event(3, { node: 1, by: CLAUDE_FOR_ALEX }), event(2, { node: 2, by: { ...CLAUDE_FOR_ALEX, userId: SAM, name: 'Sam Taylor' } })];
    expect(suggest(visible).filter((each) => each.reason === 'agent_changed')).toEqual([]);
  });

  it("suggests files the person edited themselves, once each, as they are now", () => {
    const visible = [
      event(5, { node: 1, kind: 'rename', name: 'brief.md', path: '/General/brief.md', by: SAM_DIRECT }),
      event(4, { node: 1, by: ALEX_DIRECT, at: hoursAgo(3) }),
      event(3, { node: 1, kind: 'create', by: ALEX_DIRECT, at: hoursAgo(4) }),
      event(2, { node: 2, kind: 'create', by: ALEX_DIRECT, at: hoursAgo(5) }),
    ];
    expect(suggest(visible).map((each) => [each.reason, each.nodeId, each.name, each.at])).toEqual([
      ['edited', node(1), 'brief.md', hoursAgo(3)],
      ['edited', node(2), 'file-2.md', hoursAgo(5)],
    ]);
  });

  it('leaves out deleted files and folders', () => {
    const visible = [
      event(4, { node: 1, kind: 'delete', by: SAM_DIRECT }),
      event(3, { node: 1, by: ALEX_DIRECT }),
      event(2, { node: 2, kind: 'create', nodeKind: 'folder', version: null, by: ALEX_DIRECT }),
    ];
    expect(suggest(visible)).toEqual([]);
  });

  it("suggests a file someone moved out of their My files into the person's view, lately", () => {
    const shared = event(3, { node: 1, kind: 'move', fromRootId: CASEY_FILES, by: { ...SAM_DIRECT, userId: CASEY, name: 'Casey Foster' }, at: hoursAgo(5) });
    expect(suggest([shared]).map((each) => [each.reason, each.by?.name])).toEqual([['shared', 'Casey Foster']]);
    // Weeks ago: no longer news.
    expect(suggest([{ ...shared, at: hoursAgo(24 * 20) }])).toEqual([]);
    // From a team folder, or out of the person's own My files: not shared with them.
    expect(suggest([{ ...shared, fromRootId: '55555555-5555-4555-8555-555555555555' }])).toEqual([]);
    expect(suggest([{ ...shared, fromRootId: ALEX_FILES, by: ALEX_DIRECT }]).filter((each) => each.reason === 'shared')).toEqual([]);
  });
});

describe('rankSuggestions', () => {
  const suggestion = (n: number, reason: Suggestion['reason'], hours: number): Suggestion => ({
    nodeId: node(n),
    rootId: GENERAL,
    name: `file-${n}.md`,
    path: `/General/file-${n}.md`,
    nodeKind: 'file',
    mediaType: null,
    version: 1,
    reason,
    at: hoursAgo(hours),
    by: null,
    runId: null,
  });

  it("puts agents' changes waiting for the person first, then everything else newest first", () => {
    const ranked = rankSuggestions([suggestion(1, 'edited', 1), suggestion(2, 'agent_changed', 9), suggestion(3, 'commented', 2), suggestion(4, 'shared', 0.5)]);
    expect(ranked.map((each) => [each.nodeId, each.reason])).toEqual([
      [node(2), 'agent_changed'],
      [node(4), 'shared'],
      [node(1), 'edited'],
      [node(3), 'commented'],
    ]);
  });

  it('keeps one suggestion per file, its first, and at most the limit, with at most 3 from agents', () => {
    const candidates = [
      suggestion(1, 'agent_changed', 1),
      suggestion(2, 'agent_changed', 2),
      suggestion(3, 'agent_changed', 3),
      suggestion(4, 'agent_changed', 4),
      suggestion(1, 'edited', 0.1),
      ...Array.from({ length: 10 }, (_, index) => suggestion(10 + index, 'edited', 5 + index)),
    ];
    const ranked = rankSuggestions(candidates);
    expect(ranked).toHaveLength(8);
    expect(ranked.filter((each) => each.reason === 'agent_changed').map((each) => each.nodeId)).toEqual([node(1), node(2), node(3)]);
    expect(ranked.filter((each) => each.nodeId === node(1))).toHaveLength(1);
    expect(ranked.some((each) => each.nodeId === node(4))).toBe(false);
  });
});

describe('stillThere', () => {
  // Alex made a skill (a folder with its SKILL.md), edited a page, then deleted the skill's folder:
  // the log has the folder's delete, and nothing about the SKILL.md that went with it.
  const SKILL = 10;
  const SKILL_MD = 11;
  const PAGE = 12;
  const visible = [
    event(5, { node: SKILL, kind: 'delete', nodeKind: 'folder', name: 'Untitled skill', path: '/General/Skills/Untitled skill', by: ALEX_DIRECT, at: hoursAgo(1) }),
    event(4, { node: PAGE, kind: 'update', name: 'page.md', path: '/General/page.md', by: ALEX_DIRECT, at: hoursAgo(2) }),
    event(3, { node: SKILL_MD, kind: 'create', name: 'SKILL.md', path: '/General/Skills/Untitled skill/SKILL.md', by: ALEX_DIRECT, at: hoursAgo(3) }),
  ];
  const live = (entries: Array<[number, LiveFile]>) => new Map(entries.map(([n, file]) => [node(n), file]));

  it('drops a file that went with its folder, which the change log still suggests', () => {
    const ranked = rankSuggestions(suggest(visible));
    expect(ranked.map((suggestion) => suggestion.nodeId)).toEqual([node(PAGE), node(SKILL_MD)]);
    const kept = stillThere(ranked, live([[PAGE, { rootId: GENERAL, name: 'page.md', path: '/General/page.md', version: 2 }]]));
    expect(kept.map((suggestion) => suggestion.nodeId)).toEqual([node(PAGE)]);
  });

  it('drops a file the reader can no longer open, and one now hidden; keeps the rest', () => {
    const ranked: Suggestion[] = [1, 2, 3].map((n) => ({ ...suggest([event(n, { node: n, by: ALEX_DIRECT })])[0]! }));
    const kept = stillThere(
      ranked,
      live([
        [1, { rootId: ALEX_FILES, name: 'renamed.md', path: '/My files/renamed.md', version: 7 }],
        [3, { rootId: GENERAL, name: '.draft.md', path: '/General/.draft.md', version: 2 }],
      ]),
    );
    // File 2 moved where Alex can't follow (the storage service doesn't give it); file 3 is now a dotfile.
    expect(kept).toEqual([ranked[0]]);
  });

  it('keeps every suggestion, up to the limit, when the storage service could not be asked', () => {
    const ranked: Suggestion[] = [1, 2, 3].map((n) => ({ ...suggest([event(n, { node: n, by: ALEX_DIRECT })])[0]! }));
    expect(stillThere(ranked, null)).toEqual(ranked);
    expect(stillThere(ranked, null, 2)).toEqual(ranked.slice(0, 2));
    expect(stillThere(ranked, live([[1, { rootId: GENERAL, name: 'file-1.md', path: '/General/file-1.md' }], [2, { rootId: GENERAL, name: 'file-2.md', path: '/General/file-2.md' }]]), 1)).toHaveLength(1);
  });
});
