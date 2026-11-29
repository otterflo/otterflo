// A server that stopped offering cloud machines (contracts/agent-runs.md, "Turned off"): a
// machine made while it did turns off for 7 days, its person told why and when it goes. Nobody's
// sign-in is wiped at once by a change of the setting.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe('cloud machines on a server that turned them off (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let workspaceId: string;

  beforeAll(async () => {
    t = await startTestApp({ env: { MACHINES: 'false' } });
    alex = await t.signUp('Alex Morgan');
    workspaceId = (await t.createWorkspace(alex.agent, 'Acme')).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  it("sets none up, and turns the ones it has off instead of forgetting them", async () => {
    const refused = await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(400);
    expect(refused.body.error).toEqual({ code: 'machines_off', message: "This server doesn't offer cloud machines." });

    // One made before the setting changed, signed in.
    const made = await t.db.query(
      `INSERT INTO machines (workspace_id, user_id, state, sign_in, account) VALUES ($1, $2, 'paused', 'signed_in', '{"method":"claude.ai","email":null,"plan":"Max","loginExpiresAt":null}') RETURNING id`,
      [workspaceId, alex.userId],
    );
    const machineId = made.rows[0].id as string;
    const { MachinesService } = await import('../src/machines/services/machines.service.js');
    // The database is shared with the other suites: count this one, and whatever they left.
    expect((await t.app.get(MachinesService).sweep()).turnedOff).toBeGreaterThanOrEqual(1);
    const answer = (await alex.agent.get(`/v1/workspaces/${workspaceId}/machines/mine`).expect(200)).body;
    expect(answer.offered).toBe(false);
    const mine = answer.machine;
    expect(mine).toMatchObject({ id: machineId, state: 'paused', signIn: 'signed_in', off: { reason: 'server' }, endReason: null });
    expect(mine.off.message).toMatch(/^Your cloud machine is off because this server stopped offering cloud machines\. It's deleted on .+ unless it's turned back on\.$/);
    // Still one per person: the off one is answered.
    expect((await alex.agent.post(`/v1/workspaces/${workspaceId}/machines/mine`).expect(200)).body.id).toBe(machineId);
  });
});
