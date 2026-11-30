import { describe, expect, it } from 'vitest';
import { generationKey, isTeamNote, parseLastEventId, sseFrame, teamNoteRoots } from '../notify.js';

const WS = '5e1d2c3b-4a59-4687-9a0b-1c2d3e4f5a6b';
const OTHER = '7f1d2c3b-4a59-4687-9a0b-1c2d3e4f5a6b';

describe('team notes', () => {
  it("is a team folder's own AGENTS.md, in any letter case, and nothing deeper", () => {
    expect(isTeamNote('/Marketing/AGENTS.md')).toBe(true);
    expect(isTeamNote('/Marketing/agents.md')).toBe(true);
    expect(isTeamNote('/Marketing/Spring/AGENTS.md')).toBe(false);
    expect(isTeamNote('/AGENTS.md')).toBe(false);
    expect(isTeamNote('/Marketing/README.md')).toBe(false);
    expect(isTeamNote(null)).toBe(false);
  });

  it('collects the roots whose note changed, by workspace, once each, a move counting both roots', () => {
    const roots = teamNoteRoots([
      { workspaceId: WS, rootId: 'r1', fromRootId: null, nodeKind: 'file', path: '/Marketing/AGENTS.md' },
      { workspaceId: WS, rootId: 'r1', fromRootId: null, nodeKind: 'file', path: '/Marketing/AGENTS.md' },
      { workspaceId: WS, rootId: 'r2', fromRootId: 'r3', nodeKind: 'file', path: '/Sales/AGENTS.md' },
      { workspaceId: WS, rootId: 'r4', nodeKind: 'folder', path: '/Ops/AGENTS.md' },
      { workspaceId: OTHER, rootId: 'r9', nodeKind: 'file', path: '/General/plan.md' },
    ]);
    expect([...roots]).toEqual([[WS, ['r1', 'r2', 'r3']]]);
  });
});

describe('the event stream', () => {
  it('reads Last-Event-ID as a number, or none', () => {
    expect(parseLastEventId('42')).toBe(42);
    expect(parseLastEventId([' 7 '])).toBe(7);
    expect(parseLastEventId(undefined)).toBeNull();
    expect(parseLastEventId('nope')).toBeNull();
  });

  it('writes one frame per event', () => {
    expect(sseFrame(3, 'agent-files', { workspaceId: WS, generation: 9, reasons: ['tool_rules'] })).toBe(
      `id: 3\nevent: agent-files\ndata: {"workspaceId":"${WS}","generation":9,"reasons":["tool_rules"]}\n\n`,
    );
  });

  it('keys generations without letter case', () => {
    expect(generationKey(WS.toUpperCase(), 'ABC')).toBe(`otterflo:agent-files:gen:${WS}:abc`);
  });
});
