// Settings › Memory (contracts/memory.md, "Settings › Memory"), saved twice at the same moment: a
// save changes what it was asked to change and nothing else, so "Ask first" doesn't become "Save it"
// again because somebody changed another switch.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe('memory settings saved twice at once (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;

  const patch = (body: Json) => alex.agent.patch(`/v1/workspaces/${ws}/memory/settings`).send(body);
  const stored = async (): Promise<Json> => {
    const { enabled, learn, workspaceMode } = (await alex.agent.get(`/v1/workspaces/${ws}/memory/settings`).expect(200)).body;
    return { enabled, learn, workspaceMode };
  };

  const START = { enabled: true, learn: true, workspaceMode: 'auto' };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await t.db.query('DELETE FROM memory_settings WHERE workspace_id = $1', [ws]);
    expect(await stored()).toEqual(START);
  });

  it.each<[string, Json]>([
    ['whether memory is on', { enabled: false }],
    ['whether agents learn', { learn: false }],
    ['when agents ask', { workspaceMode: 'ask' }],
  ])('changes %s, and leaves the rest', async (_, body) => {
    // Nobody has saved any yet.
    expect((await patch(body).expect(200)).body).toMatchObject({ ...START, ...body });

    // Everything else was changed at the same moment.
    await savedMeanwhile(
      t,
      `SELECT 1 FROM memory_settings WHERE workspace_id = '${ws}' FOR UPDATE`,
      (db) => db.query(`UPDATE memory_settings SET enabled = false, learn = false, mode = 'ask' WHERE workspace_id = $1`, [ws]),
      () => patch(body).expect(200),
    );
    expect(await stored()).toEqual({ enabled: false, learn: false, workspaceMode: 'ask', ...body });
  });

  it("tells everyone's agents when memory comes back, also when it was turned off at the same moment", async () => {
    await patch({ enabled: true }).expect(200);
    const { AgentFilesNotifier } = await import('../src/agent-files/services/agent-files-notifier.service.js');
    const notifier = t.app.get(AgentFilesNotifier);
    const told: unknown[][] = [];
    const touch = notifier.touch;
    notifier.touch = (async (...args: unknown[]) => void told.push(args)) as typeof touch;
    try {
      await savedMeanwhile(
        t,
        `SELECT 1 FROM memory_settings WHERE workspace_id = '${ws}' FOR UPDATE`,
        (db) => db.query(`UPDATE memory_settings SET enabled = false WHERE workspace_id = $1`, [ws]),
        () => patch({ enabled: true }).expect(200),
      );
      expect(told).toEqual([[ws, 'everyone', 'memory']]);
      // Nothing changes, so there is nothing to tell.
      await patch({ enabled: true, learn: false }).expect(200);
      expect(told).toHaveLength(1);
    } finally {
      notifier.touch = touch;
    }
    expect(await stored()).toEqual({ ...START, learn: false });
  });
});
