// Members: their teams and when they were last active, role changes, removal and leaving.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemberActivityService } from '../src/members/services/member-activity.service.js';
import { RunTokensService } from '../src/auth/services/run-tokens.service.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Member = { userId: string; role: string; teamIds: string[]; lastActiveAt: string | null };

const ACCEPT = 'application/json, text/event-stream';
const initialize = (client: string) => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: client, version: '1' } },
});

describe('workspace members (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  // A second later than now: the owner's row has the API's clock, which may run ahead of the database's.
  const join = (workspaceId: string, person: Person, role = 'member') =>
    t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES ($1, $2, $3, clock_timestamp() + interval '1 second')`, [
      workspaceId,
      person.userId,
      role,
    ]);

  /** A workspace with an owner (Alex), an admin (Jordan) and two members (Sam, Drew). */
  async function workspace(name: string) {
    const alex = await t.signUp('Alex Morgan');
    const jordan = await t.signUp('Jordan Bailey');
    const sam = await t.signUp('Sam Carter');
    const drew = await t.signUp('Drew Foster');
    const { id } = await t.createWorkspace(alex.agent, name);
    await join(id, jordan, 'admin');
    await join(id, sam);
    await join(id, drew);
    return { id, alex, jordan, sam, drew };
  }

  const members = async (workspaceId: string, person: Person) =>
    (await person.agent.get(`/v1/workspaces/${workspaceId}/members`).expect(200)).body as Member[];
  const memberOf = async (workspaceId: string, viewer: Person, person: Person) =>
    (await members(workspaceId, viewer)).find((m) => m.userId === person.userId);
  const lastActive = async (workspaceId: string, person: Person): Promise<Date | null> => {
    const { rows } = await t.db.query(`SELECT last_active_at FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, person.userId]);
    return rows[0]?.last_active_at ?? null;
  };
  /** Puts someone's last activity back (or clears it), and lets their next request write again. */
  const setLastActive = async (workspaceId: string, person: Person, value: string | null) => {
    await t.db.query(
      `UPDATE workspace_members SET last_active_at = ${value === null ? 'NULL' : `now() - interval '${value}'`} WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, person.userId],
    );
    t.app.get(MemberActivityService).forget(workspaceId, person.userId);
  };

  it("lists each member's teams besides General, as far as the caller can see them", async () => {
    const { id, alex, jordan, sam, drew } = await workspace('Team lists');
    const ops = (await alex.agent.post(`/v1/workspaces/${id}/teams`).send({ name: 'Ops', color: 'saffron' }).expect(201)).body;
    const design = (await alex.agent.post(`/v1/workspaces/${id}/teams`).send({ name: 'Design', color: 'magenta' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${id}/teams/${design.id}/members`).send({ userId: sam.userId }).expect(204);
    await alex.agent.post(`/v1/workspaces/${id}/teams/${ops.id}/members`).send({ userId: drew.userId }).expect(204);

    const all = await members(id, alex);
    expect(all[0]).toEqual({
      userId: alex.userId,
      name: 'Alex Morgan',
      email: alex.email,
      image: null,
      role: 'owner',
      // By team name, like the teams list.
      teamIds: [design.id, ops.id],
      lastActiveAt: expect.any(String),
    });
    const teamsBy = (list: Member[]) => list.map((m) => [m.userId, m.teamIds]);
    const everything = [
      [alex.userId, [design.id, ops.id]],
      [jordan.userId, []],
      [sam.userId, [design.id]],
      [drew.userId, [ops.id]],
    ];
    expect(teamsBy(all)).toEqual(everything);
    expect(teamsBy(await members(id, jordan))).toEqual(everything);
    // A member sees only the teams they belong to.
    expect(teamsBy(await members(id, sam))).toEqual([
      [alex.userId, [design.id]],
      [jordan.userId, []],
      [sam.userId, [design.id]],
      [drew.userId, []],
    ]);
  });

  it('notes when people were last active: sessions and API keys count, run tokens do not, at most every 5 minutes', async () => {
    const { id, alex, sam } = await workspace('Activity');
    // Sam joined without making a request here yet; Alex's own request counts at once.
    expect(await memberOf(id, alex, sam)).toMatchObject({ lastActiveAt: null });
    expect((await memberOf(id, alex, alex))?.lastActiveAt).toEqual(expect.any(String));

    // A session request under /v1/workspaces/:id counts for that workspace.
    await sam.agent.get(`/v1/workspaces/${id}`).expect(200);
    const first = await lastActive(id, sam);
    expect(first).toBeInstanceOf(Date);
    expect(Date.now() - first!.getTime()).toBeLessThan(60_000);
    expect(new Date((await memberOf(id, alex, sam))!.lastActiveAt!).getTime()).toBe(first!.getTime());

    // Busy clients don't write on every request: this instance remembers its last write.
    await t.db.query(`UPDATE workspace_members SET last_active_at = now() - interval '10 minutes' WHERE workspace_id = $1 AND user_id = $2`, [id, sam.userId]);
    const tenMinutesAgo = await lastActive(id, sam);
    await sam.agent.get(`/v1/workspaces/${id}/teams`).expect(200);
    expect(await lastActive(id, sam)).toEqual(tenMinutesAgo);
    // Nor does another instance within 5 minutes of the last write (the conditional UPDATE).
    await setLastActive(id, sam, '1 minute');
    const minuteAgo = await lastActive(id, sam);
    await sam.agent.get(`/v1/workspaces/${id}/teams`).expect(200);
    expect(await lastActive(id, sam)).toEqual(minuteAgo);
    await setLastActive(id, sam, '10 minutes');
    await sam.agent.get(`/v1/workspaces/${id}/teams`).expect(200);
    expect((await lastActive(id, sam))!.getTime()).toBeGreaterThan(minuteAgo!.getTime());

    // Other routes count for the workspace in their ?workspaceId=, and never for the session's
    // active workspace: two tabs on two workspaces each count for their own.
    await sam.agent.post('/api/auth/organization/set-active').send({ organizationId: id }).expect(200);
    await setLastActive(id, sam, null);
    await sam.agent.get('/v1/me').expect(200);
    expect(await lastActive(id, sam)).toBeNull();
    await sam.agent.get(`/v1/tasks/GEN-404?workspaceId=${id}`).expect(404);
    expect(await lastActive(id, sam)).toBeInstanceOf(Date);

    // An API key counts for its workspace, over REST and over MCP.
    const key = (await sam.agent.post(`/v1/workspaces/${id}/api-keys`).send({ name: 'Laptop' }).expect(201)).body.key as string;
    await setLastActive(id, sam, null);
    await t.browser().get('/v1/me').set('authorization', `Bearer ${key}`).expect(200);
    expect(await lastActive(id, sam)).toBeInstanceOf(Date);
    await setLastActive(id, sam, null);
    await t.browser().post('/mcp').set({ accept: ACCEPT, authorization: `Bearer ${key}` }).send(initialize('claude-code')).expect(200);
    expect(await lastActive(id, sam)).toBeInstanceOf(Date);

    // An agent run's token does not: the run works for Sam, but Sam wasn't there.
    const chatId = (await sam.agent.post(`/v1/workspaces/${id}/chats`).send({}).expect(201)).body.id as string;
    const runId = (await sam.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const { token } = t.app.get(RunTokensService).mint({ runId, userId: sam.userId, workspaceId: id, agent: { id: 'otterflo', name: 'Otterflo' }, ttlSeconds: 600 });
    await setLastActive(id, sam, null);
    const init = await t.browser().post('/internal/mcp').set({ accept: ACCEPT, authorization: `Bearer ${token}` }).send(initialize('otterflo-agent')).expect(200);
    await t.browser()
      .post('/internal/mcp')
      .set({ accept: ACCEPT, authorization: `Bearer ${token}`, 'mcp-session-id': init.headers['mcp-session-id'], 'mcp-protocol-version': '2025-06-18' })
      .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
      .expect(200);
    expect(await lastActive(id, sam)).toBeNull();
    await sam.agent.post(`/v1/runs/${runId}/stop`).expect(202);
  });

  it('changes roles: owners change anyone, admins change members and admins, members nobody', async () => {
    const { id, alex, jordan, sam, drew } = await workspace('Roles');
    const role = (by: Person, person: Person, value: string) =>
      by.agent.patch(`/v1/workspaces/${id}/members/${person.userId}`).send({ role: value });

    // Members change nothing, not even their own role.
    expect((await role(sam, drew, 'admin').expect(403)).body.error.code).toBe('forbidden');
    await role(sam, sam, 'admin').expect(403);

    // Admins change members and admins, themselves too, but not owners, and make nobody an owner.
    const promoted = await role(jordan, sam, 'admin').expect(200);
    expect(promoted.body).toEqual({
      userId: sam.userId,
      name: 'Sam Carter',
      email: sam.email,
      image: null,
      role: 'admin',
      teamIds: [],
      // Sam's refused request above counted.
      lastActiveAt: expect.any(String),
    });
    await role(jordan, sam, 'member').expect(200);
    await role(jordan, alex, 'admin').expect(403);
    expect((await role(jordan, drew, 'owner').expect(403)).body.error.message).toMatch(/Only owners can make someone an owner/);

    // Owners change anyone.
    expect((await role(alex, jordan, 'owner').expect(200)).body.role).toBe('owner');
    await role(jordan, jordan, 'admin').expect(200);

    // The last owner can't step down.
    const last = await role(alex, alex, 'admin').expect(409);
    expect(last.body).toEqual({ error: { code: 'last_owner', message: expect.stringMatching(/needs an owner/) } });
    expect((await role(alex, alex, 'owner').expect(200)).body.role).toBe('owner');
    await role(alex, drew, 'owner').expect(200);
    await role(alex, alex, 'member').expect(200);
    expect((await members(id, drew)).map((m) => [m.userId, m.role])).toEqual([
      [alex.userId, 'member'],
      [jordan.userId, 'admin'],
      [sam.userId, 'member'],
      [drew.userId, 'owner'],
    ]);

    // Validation, strangers, API keys and Better Auth's own route.
    await role(drew, sam, 'superuser').expect(400);
    await drew.agent.patch(`/v1/workspaces/${id}/members/00000000-0000-4000-8000-000000000000`).send({ role: 'admin' }).expect(404);
    await drew.agent.patch(`/v1/workspaces/${id}/members/not-a-user`).send({ role: 'admin' }).expect(404);
    const stranger = await t.signUp('Jamie Shaw');
    await role(stranger, sam, 'admin').expect(404);
    const key = (await drew.agent.post(`/v1/workspaces/${id}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    await t.browser().patch(`/v1/workspaces/${id}/members/${sam.userId}`).set('authorization', `Bearer ${key}`).send({ role: 'admin' }).expect(403);
    const closed = await drew.agent.post('/api/auth/organization/update-member-role').send({ memberId: sam.userId, role: 'admin', organizationId: id }).expect(404);
    expect(closed.body.message).toMatch(/PATCH \/v1\/workspaces\/\{id\}\/members\/\{userId\}/);
  });

  it('removes people, and lets anyone leave except the last owner', async () => {
    const { id, alex, jordan, sam, drew } = await workspace('Removal');
    const remove = (by: Person, person: Person) => by.agent.delete(`/v1/workspaces/${id}/members/${person.userId}`);

    expect((await remove(sam, drew).expect(403)).body.error.code).toBe('forbidden');
    expect((await remove(jordan, alex).expect(403)).body.error.message).toMatch(/Only owners can remove an owner/);
    const last = await remove(alex, alex).expect(409);
    expect(last.body.error.code).toBe('last_owner');
    await alex.agent.delete(`/v1/workspaces/${id}/members/00000000-0000-4000-8000-000000000000`).expect(404);
    for (const path of ['remove-member', 'leave']) {
      const closed = await sam.agent.post(`/api/auth/organization/${path}`).send({ memberIdOrEmail: drew.email, organizationId: id }).expect(404);
      expect(closed.body.message).toMatch(/DELETE \/v1\/workspaces\/\{id\}\/members/);
    }

    // Sam has a team, a key, a run and a session working in the workspace.
    const design = (await alex.agent.post(`/v1/workspaces/${id}/teams`).send({ name: 'Design', color: 'violet' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${id}/teams/${design.id}/members`).send({ userId: sam.userId }).expect(204);
    await sam.agent.post('/api/auth/organization/set-active').send({ organizationId: id }).expect(200);
    const key = (await sam.agent.post(`/v1/workspaces/${id}/api-keys`).send({ name: 'Codex' }).expect(201)).body;
    // A key for a workspace of Sam's own, which removal here leaves alone.
    const own = await t.createWorkspace(sam.agent, 'Sam at home');
    const ownKey = (await sam.agent.post(`/v1/workspaces/${own.id}/api-keys`).send({ name: 'Home' }).expect(201)).body;
    await sam.agent.post('/api/auth/organization/set-active').send({ organizationId: id }).expect(200);
    const chatId = (await sam.agent.post(`/v1/workspaces/${id}/chats`).send({}).expect(201)).body.id as string;
    const runId = (await sam.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Hi', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    expect((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.status).toBe('queued');

    // An admin removes Sam.
    await remove(jordan, sam).expect(204);
    expect((await members(id, alex)).map((m) => m.userId)).toEqual([alex.userId, jordan.userId, drew.userId]);
    const teams = (await alex.agent.get(`/v1/workspaces/${id}/teams`).expect(200)).body as Array<{ id: string; memberCount: number }>;
    expect(teams.find((team) => team.id === design.id)?.memberCount).toBe(1);
    const counted = await t.db.query(`SELECT member_count FROM teams WHERE id = $1`, [design.id]);
    expect(counted.rows[0].member_count).toBe(1);
    const teamRows = await t.db.query(`SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.user_id = $1 AND t.workspace_id = $2`, [
      sam.userId,
      id,
    ]);
    expect(teamRows.rowCount).toBe(0);

    // Their run stops, as stopped by Jordan.
    const stopped = await eventually(async () => {
      const { rows } = await t.db.query(`SELECT status, stopped_by FROM runs WHERE id = $1`, [runId]);
      return rows[0]?.status === 'stopped' ? rows[0] : undefined;
    });
    expect(stopped.stopped_by).toEqual({ userId: jordan.userId, name: 'Jordan Bailey' });

    // Their key for this workspace is gone; their key elsewhere is kept. Their session no longer reaches here.
    expect((await t.db.query(`SELECT 1 FROM api_keys WHERE id = $1`, [key.id])).rowCount).toBe(0);
    await t.browser().get(`/v1/workspaces/${id}`).set('authorization', `Bearer ${key.key}`).expect(401);
    await t.browser().post('/mcp').set({ accept: ACCEPT, authorization: `Bearer ${key.key}` }).send(initialize('codex')).expect(401);
    expect((await t.db.query(`SELECT 1 FROM api_keys WHERE id = $1`, [ownKey.id])).rowCount).toBe(1);
    await t.browser().get(`/v1/workspaces/${own.id}`).set('authorization', `Bearer ${ownKey.key}`).expect(200);
    await sam.agent.get(`/v1/workspaces/${id}`).expect(404);
    expect((await sam.agent.get('/v1/me').expect(200)).body).toMatchObject({ workspaces: [{ id: own.id }], activeWorkspaceId: null });
    const session = await t.db.query(`SELECT active_workspace_id FROM sessions WHERE user_id = $1`, [sam.userId]);
    expect(session.rows.map((row) => row.active_workspace_id)).toEqual([null]);
    await remove(alex, sam).expect(404);

    // Drew leaves; the owner removes the admin.
    await remove(drew, drew).expect(204);
    await drew.agent.get(`/v1/workspaces/${id}`).expect(404);
    await remove(alex, jordan).expect(204);
    expect((await members(id, alex)).map((m) => m.userId)).toEqual([alex.userId]);

    // An API key can't remove people, and the last owner still can't leave.
    const ownerKey = (await alex.agent.post(`/v1/workspaces/${id}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    await t.browser().delete(`/v1/workspaces/${id}/members/${alex.userId}`).set('authorization', `Bearer ${ownerKey}`).expect(403);
    await remove(alex, alex).expect(409);
  });

  it('lets an owner leave once someone else is an owner too', async () => {
    const { id, alex, jordan } = await workspace('Handover');
    await alex.agent.patch(`/v1/workspaces/${id}/members/${jordan.userId}`).send({ role: 'owner' }).expect(200);
    await alex.agent.delete(`/v1/workspaces/${id}/members/${alex.userId}`).expect(204);
    expect((await members(id, jordan)).map((m) => [m.userId, m.role])).toEqual([
      [jordan.userId, 'owner'],
      expect.anything(),
      expect.anything(),
    ]);
    await alex.agent.get(`/v1/workspaces/${id}`).expect(404);
  });
});
