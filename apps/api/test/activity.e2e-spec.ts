import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

describe('change events into activity (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  const rows = async (workspaceId: string) =>
    (await t.db.query<{ seq: string; kind: string; path: string }>(
      `SELECT seq, event->>'kind' AS kind, event->>'path' AS path FROM activity WHERE workspace_id = $1 ORDER BY seq`,
      [workspaceId],
    )).rows;

  it("stores the storage service's change events from the Redis Stream", async () => {
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Active');
    await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Design', color: 'magenta' }).expect(201);

    const stored = await eventually(async () => {
      const found = await rows(workspaceId);
      return found.length >= 2 ? found : undefined;
    });
    expect(stored).toEqual([
      { seq: '1', kind: 'create', path: '/General' },
      { seq: '2', kind: 'create', path: '/Design' },
    ]);
  });

  it('ignores redelivered events and skips entries that are not change events', async () => {
    const workspaceId = randomUUID();
    const event = { seq: 7, workspaceId, nodeId: randomUUID(), kind: 'update', path: '/General/a.md' };
    await t.redis.xadd('otterflo:changes', '*', 'event', JSON.stringify(event));
    await t.redis.xadd('otterflo:changes', '*', 'event', JSON.stringify(event));
    await t.redis.xadd('otterflo:changes', '*', 'event', 'not json');
    await t.redis.xadd('otterflo:changes', '*', 'event', JSON.stringify({ ...event, seq: 8 }));

    const stored = await eventually(async () => {
      const found = await rows(workspaceId);
      return found.length >= 2 ? found : undefined;
    });
    expect(stored.map((row) => row.seq)).toEqual(['7', '8']);

    // Everything was acknowledged, bad entries included.
    await eventually(async () => {
      const pending = (await t.redis.xpending('otterflo:changes', 'api')) as [number, ...unknown[]];
      return pending[0] === 0 ? true : undefined;
    });
  });
});
