import { describe, expect, it } from 'vitest';
import { designChannel, parseEvent, recentKey, REPLAY_MAX, replayable, sseFrame } from '../design-events.js';

describe('design events', () => {
  it('travel on design:<workspaceId>:<nodeId>, and are kept apart for the replay', () => {
    expect(designChannel('w1', 'n1')).toBe('design:w1:n1');
    expect(recentKey('w1', 'n1')).not.toBe(designChannel('w1', 'n1'));
  });

  it('go out as server-sent events named by their type, with their id', () => {
    expect(sseFrame({ type: 'design.changed', id: 'abc_1', nodeIds: ['x'], at: 't' } as never)).toBe(
      'id: abc_1\nevent: design.changed\ndata: {"type":"design.changed","id":"abc_1","nodeIds":["x"],"at":"t"}\n\n',
    );
    // A comment event published straight to the channel has no id; an odd type is a plain message.
    expect(sseFrame({ type: 'design.comment', commentId: 'c1' })).toBe('event: design.comment\ndata: {"type":"design.comment","commentId":"c1"}\n\n');
    expect(sseFrame({ type: 'Bad Type\nevent: x' }).startsWith('event: message\n')).toBe(true);
  });

  it('read only objects with a type', () => {
    expect(parseEvent('{"type":"design.comment"}')).toEqual({ type: 'design.comment' });
    expect(parseEvent('[1]')).toBeNull();
    expect(parseEvent('{"no":"type"}')).toBeNull();
    expect(parseEvent('nope')).toBeNull();
  });

  it('replay the last 2 minutes, at most 20 events, oldest first', () => {
    const now = Date.parse('2026-11-25T12:00:00Z');
    const at = (secondsAgo: number) => new Date(now - secondsAgo * 1000).toISOString();
    // The list holds newest first.
    const stored = [
      JSON.stringify({ type: 'design.activity', status: 'done', at: at(1) }),
      JSON.stringify({ type: 'design.activity', status: 'started', at: at(5) }),
      'not json',
      JSON.stringify({ type: 'design.changed', at: at(200) }),
    ];
    expect(replayable(stored, now).map((e) => (e as { status?: string }).status ?? e.type)).toEqual(['started', 'done']);
    const many = Array.from({ length: 30 }, (_, i) => JSON.stringify({ type: 'x', n: i, at: at(i) }));
    expect(replayable(many, now)).toHaveLength(REPLAY_MAX);
  });
});
