import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { ACTIVITY_INTERVAL_MS, ActivityThrottle, activityWorkspaceId } from '../member-activity.service.js';

const WS = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const OTHER = '7d3f1a52-1c9e-4b7a-8f20-5e6d4c3b2a10';

const person = (extra: Partial<Actor> = {}): Actor => ({
  userId: '11111111-1111-4111-8111-111111111111',
  name: 'Priya Shah',
  email: 'priya@example.com',
  image: null,
  apiKey: null,
  activeWorkspaceId: OTHER,
  ...extra,
});

describe('ActivityThrottle', () => {
  it('lets a member write once per interval', () => {
    let now = 1_000_000;
    const throttle = new ActivityThrottle(ACTIVITY_INTERVAL_MS, () => now);
    expect(throttle.take('a')).toBe(true);
    expect(throttle.take('a')).toBe(false);
    expect(throttle.take('b')).toBe(true);
    now += ACTIVITY_INTERVAL_MS - 1;
    expect(throttle.take('a')).toBe(false);
    now += 1;
    expect(throttle.take('a')).toBe(true);
    throttle.forget('a');
    expect(throttle.take('a')).toBe(true);
  });

  it('drops expired entries once it holds many', () => {
    let now = 0;
    const throttle = new ActivityThrottle(1_000, () => now);
    for (let i = 0; i < 10_000; i++) throttle.take(`old-${i}`);
    now = 5_000;
    throttle.take('recent');
    expect(throttle.size).toBe(1);
    expect(throttle.take('old-1')).toBe(true);
  });
});

describe('activityWorkspaceId', () => {
  it("counts a session request for the path's workspace, else its ?workspaceId=, never the active one", () => {
    expect(activityWorkspaceId(`/v1/workspaces/${WS}/members`, person())).toBe(WS);
    expect(activityWorkspaceId(`/v1/workspaces/${WS.toUpperCase()}`, person())).toBe(WS);
    // The path wins over the query.
    expect(activityWorkspaceId(`/v1/workspaces/${WS}/teams?workspaceId=${OTHER}`, person())).toBe(WS);
    expect(activityWorkspaceId('/v1/workspaces/not-a-workspace', person())).toBeNull();
    expect(activityWorkspaceId(`/v1/workspaces/not-a-workspace?workspaceId=${OTHER}`, person())).toBeNull();
    // Task routes name theirs in the query.
    expect(activityWorkspaceId(`/v1/tasks/MKT-1?workspaceId=${WS}`, person())).toBe(WS);
    expect(activityWorkspaceId(`/v1/tasks/MKT-1?limit=5&workspaceId=${WS.toUpperCase()}`, person())).toBe(WS);
    expect(activityWorkspaceId('/v1/tasks/MKT-1?workspaceId=not-a-workspace', person())).toBeNull();
    expect(activityWorkspaceId('/v1/tasks/MKT-1?workspaceId=', person())).toBeNull();
    // Nothing named: nothing counts, whatever the session's active workspace.
    expect(activityWorkspaceId('/v1/chats/abc/messages', person())).toBeNull();
    expect(activityWorkspaceId('/v1/workspaces', person())).toBeNull();
    expect(activityWorkspaceId('/v1/me', person())).toBeNull();
    expect(activityWorkspaceId('/v1/me', person({ activeWorkspaceId: null }))).toBeNull();
    expect(activityWorkspaceId(`/v1/me#workspaceId=${WS}`, person())).toBeNull();
  });

  it("counts an API key for its own workspace, and never a run token", () => {
    const key = { id: '22222222-2222-4222-8222-222222222222', name: 'Laptop', workspaceId: WS };
    expect(activityWorkspaceId(`/v1/workspaces/${OTHER}/teams`, person({ apiKey: key }))).toBe(WS);
    const run = { id: '33333333-3333-4333-8333-333333333333', agent: { id: 'otterflo', name: 'Otterflo' }, expiresAt: new Date(Date.now() + 60_000) };
    expect(activityWorkspaceId('/mcp', person({ apiKey: { ...key, id: `run:${run.id}` }, run }))).toBeNull();
  });
});
