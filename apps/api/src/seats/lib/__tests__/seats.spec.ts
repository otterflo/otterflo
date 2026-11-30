import { describe, expect, it } from 'vitest';
import { editorOfChange, HOSTED_TAG, hostedEditorTag, newSeatTag, oldestDay, readSeatsAnswer, SERVER_TAG, seatRecord, utcDay } from '../seats.js';

const WS = '0B9E2C1A-4F3D-4E6B-9A7C-1D2E3F4A5B6C';
const USER = '7c6b5a4f-3e2d-4c1b-8a9f-0e1d2c3b4a5f';

describe('seat records', () => {
  it('tags a hosted person by their id, and a self-hosted one by a random tag the cloud takes', () => {
    expect(hostedEditorTag(USER.toUpperCase())).toBe(`user:${USER}`);
    expect(HOSTED_TAG.test(hostedEditorTag(USER))).toBe(true);
    const tag = newSeatTag();
    expect(SERVER_TAG.test(tag)).toBe(true);
    expect(newSeatTag()).not.toBe(tag);
  });

  it("names each record's ref exactly as the cloud wants it", () => {
    expect(seatRecord(WS, '2026-11-30', `user:${USER}`)).toEqual({
      workspaceId: WS.toLowerCase(),
      meter: 'editor_day',
      editor: `user:${USER}`,
      day: '2026-11-30',
      ref: `editor_day:${WS.toLowerCase()}:2026-11-30:user:${USER}`,
    });
  });

  it('counts the UTC day, and the cloud takes 35 days back', () => {
    expect(utcDay(new Date('2026-11-30T23:59:59-05:00'))).toBe('2026-12-01');
    expect(oldestDay(new Date('2026-12-31T12:00:00Z'))).toBe('2026-11-26');
  });

  it("reads the cloud's answer, or nothing that isn't the contract's", () => {
    expect(readSeatsAnswer({ accepted: 3, duplicates: 1 })).toEqual({ accepted: 3, duplicates: 1 });
    expect(readSeatsAnswer({ accepted: '3' })).toBeNull();
  });
});

describe('editorOfChange', () => {
  const change = { workspaceId: WS, nodeKind: 'file', kind: 'update', by: { userId: USER, agent: null }, at: '2026-11-30T10:00:00.000Z' };

  it('counts a person who changed a file themselves', () => {
    expect(editorOfChange(change)).toEqual({ workspaceId: WS.toLowerCase(), userId: USER, day: '2026-11-30' });
    for (const kind of ['create', 'rename', 'move', 'delete', 'restore']) expect(editorOfChange({ ...change, kind })).not.toBeNull();
  });

  it("counts nobody for an agent's change, a folder, or a person who only reads", () => {
    expect(editorOfChange({ ...change, by: { userId: USER, agent: { id: 'claude-code', name: 'Claude Code' } } })).toBeNull();
    expect(editorOfChange({ ...change, nodeKind: 'folder' })).toBeNull();
    expect(editorOfChange({ ...change, kind: 'read' })).toBeNull();
    expect(editorOfChange({ ...change, by: null })).toBeNull();
    expect(editorOfChange({ ...change, by: { userId: 'u_1' } })).toBeNull();
  });
});
