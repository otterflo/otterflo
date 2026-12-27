// Sharing an account (contracts/plugins.md, "Sharing an account"; P20) end to end, on the fake
// Otterflo Cloud: "Shared with the team" ↔ "Only me" on an existing account. Its id, name and rules
// stay; its owner tag moves at the connect service; its teams lose it, routines their owners can't
// run pause with an Inbox item, cards waiting for people who lose it are canceled, and lookups it
// answered go back to Otterflo's own. Members can't share; someone else's own is never taken.
import { lookupById } from '@otterflo/lookups';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLOUD_KEY, cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

const ADMIN_EMAIL = serverAdminEmail();
type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>> & { keyId: string };

const path = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

describe('sharing an account: shared with the team ↔ only me (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let dana: Person;
  let sam: Person;
  let casey: Person;
  let ws: string;
  let general: Json;
  let sales: Json;
  let fake: import('../src/plugins/lib/fake-connect-client.js').FakeConnect;

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>, role: string): Promise<Person> => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    const keyId = (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.id as string;
    return { ...person, keyId };
  };
  /** Connects an account in a new tab and back (the fake consent screen as `account`). */
  const connect = async (person: Person, body: Json, account: string): Promise<string> => {
    const flow = (await person.agent.post(`/v1/workspaces/${ws}/plugins/accounts/connect`).send(body).expect(201)).body as Json;
    const tab = await t.browser().get(`${path(flow.url)}?${new URLSearchParams({ account })}`).expect(302);
    await t.browser().get(path(tab.headers.location!)).expect(302);
    const done = (await person.agent.get(`/v1/plugins/connect-flows/${flow.id}`).expect(200)).body as Json;
    expect(done.status).toBe('connected');
    return done.account.id as string;
  };
  /** A routine of `person`'s whose runs used the account (contracts/routines.md, "Plugin"). */
  const routineUsing = async (person: Person, accountId: string, name: string, teamId: string): Promise<string> => {
    const routine = (await person.agent.post(`/v1/workspaces/${ws}/routines`).send({ name, folder: { teamId }, instruction: 'Post the notes.', triggers: [{ kind: 'webhook' }] }).expect(201)).body;
    await t.db.query(
      `INSERT INTO plugin_calls (workspace_id, account_id, account_handle, provider, routine_id, user_id, agent, api, ability, writes, summary, outcome)
       VALUES ($1, $2, 'acme', 'notion', $3, $4, '{"id":"otterflo","name":"Otterflo"}', 'notion.pages.create', 'change', true, 'Create a page', 'ran')`,
      [ws, accountId, routine.id, person.userId],
    );
    return routine.id as string;
  };
  /** A write card waiting on the account, for `person` (a key's call that asked). */
  const waitingCard = async (person: Person, accountId: string): Promise<string> => {
    const rows = await t.db.query(
      `INSERT INTO approvals (id, workspace_id, requested_for, api_key_id, tool, title, details, input, source, agent, expires_at, plugin)
       VALUES (gen_random_uuid(), $1, $2, $3, 'run_plugin_api', 'Create a page', 'Create a page in Notion.', '{}', 'mcp', '{"id":"claude-code","name":"Claude Code"}', now() + interval '10 minutes', $4)
       RETURNING id`,
      [ws, person.userId, person.keyId, JSON.stringify({ account: { id: accountId } })],
    );
    return rows.rows[0].id as string;
  };

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
    fake = (await cloudOf(t)).fakeConnect;
    await resetCloud(t);
    const admin = await signUpWith(t, 'Jordan Bailey', ADMIN_EMAIL);
    const alexSignUp = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alexSignUp.agent, 'Acme')).id;
    const alexKey = (await alexSignUp.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.id as string;
    alex = { ...alexSignUp, keyId: alexKey };
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    casey = await join(await t.signUp('Casey Lee'), 'member');
    const teams = (await alex.agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[];
    general = teams.find((team) => team.isGeneral)!;
    sales = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Sales', color: 'orange' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${sales.id}/members`).send({ userId: sam.userId }).expect(204);
    await linkWithKey(admin, CLOUD_KEY, { models: false });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('makes a shared account its person’s own: its teams, others’ routines and cards and its lookups stop; name and rules stay', async () => {
    const id = await connect(dana, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: sales.id }] }, 'Acme');
    await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ rules: { change: 'allowed' } }).expect(200);
    const samRoutine = await routineUsing(sam, id, 'Weekly pipeline report', sales.id);
    const danaRoutine = await routineUsing(dana, id, 'New lead follow-up', sales.id);
    const samCard = await waitingCard(sam, id);
    const danaCard = await waitingCard(dana, id);
    await t.db.query(
      `INSERT INTO lookup_switches (workspace_id, team_id, target, "on", answered_by_account_id, set_by) VALUES ($1, NULL, 'lookup:company_lookup', false, $2, $3)`,
      [ws, id, dana.userId],
    );

    // Who may: not a member who didn't connect it, not someone who can't see it.
    await sam.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'me' }).expect(403);
    await casey.agent.get(`/v1/plugins/accounts/${id}/owner-change?to=me`).expect(404);
    await dana.agent.get(`/v1/plugins/accounts/${id}/owner-change?to=nobody`).expect(400);

    const preview = (await dana.agent.get(`/v1/plugins/accounts/${id}/owner-change?to=me`).expect(200)).body;
    expect(preview).toEqual({
      to: 'me',
      teamsLosing: [{ teamId: sales.id, name: 'Sales', folder: null }],
      routines: [{ id: samRoutine, name: 'Weekly pipeline report', owner: { userId: sam.userId, name: 'Sam Taylor' } }],
      approvals: 1,
      lookups: [{ id: 'company_lookup', title: lookupById('company_lookup')!.title }],
    });
    // A preview changes nothing.
    expect(fake.ownerChanges).toEqual([]);

    const tagBefore = fake.accounts.get(id)!.owner;
    expect(tagBefore).toBe('workspace');
    const moved = (await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'me' }).expect(200)).body;
    expect(moved).toMatchObject({ id, name: 'Acme Notion', owner: { kind: 'person', userId: dana.userId, name: 'Dana Brooks' }, usedBy: null, canManage: true, cantSee: null });
    expect(moved.abilities.find((ability: Json) => ability.id === 'change').rule).toBe('allowed');
    // The connect service keeps Dana's tag now, with the same account id.
    expect(fake.accounts.get(id)!.owner).toMatch(/^person:[A-Za-z0-9_-]{32}$/);
    expect(fake.ownerChanges).toEqual([{ accountId: id, owner: fake.accounts.get(id)!.owner }]);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM plugin_account_access WHERE account_id = $1`, [id])).rows[0].n).toBe(0);

    expect((await sam.agent.get(`/v1/routines/${samRoutine}`).expect(200)).body).toMatchObject({ state: 'paused', pausedReason: 'lost_access' });
    expect((await dana.agent.get(`/v1/routines/${danaRoutine}`).expect(200)).body).toMatchObject({ state: 'active' });
    const inbox = (await sam.agent.get(`/v1/workspaces/${ws}/inbox/routines`).expect(200)).body as Json[];
    expect(inbox[0]).toMatchObject({ reason: 'lost_access', message: 'Paused: Acme Notion is now only for Dana. Change the routine, or ask Dana to share it again.' });
    const cards = (await t.db.query(`SELECT id, status FROM approvals WHERE id = ANY($1::uuid[])`, [[samCard, danaCard]])).rows;
    expect(Object.fromEntries(cards.map((card: Json) => [card.id, card.status]))).toEqual({ [samCard]: 'canceled', [danaCard]: 'pending' });
    expect((await t.db.query(`SELECT answered_by_account_id FROM lookup_switches WHERE workspace_id = $1 AND target = 'lookup:company_lookup'`, [ws])).rows[0].answered_by_account_id).toBeNull();
    await sam.agent.get(`/v1/plugins/accounts/${id}`).expect(404);

    // Someone else's own is never taken or shared, even by an owner; its own person again is nothing new.
    await alex.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'me' }).expect(403);
    await alex.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'workspace', usedBy: [{ teamId: general.id }] }).expect(403);
    await alex.agent.get(`/v1/plugins/accounts/${id}/owner-change?to=me`).expect(403);
    await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'me' }).expect(200);
    expect(fake.ownerChanges).toHaveLength(1);
  });

  it('shares someone’s own account with the team folders an owner or admin picks; members can’t', async () => {
    const samOwn = await connect(sam, { provider: 'notion', owner: 'me' }, 'sam@acme.example');
    await sam.agent.patch(`/v1/plugins/accounts/${samOwn}`).send({ owner: 'workspace', usedBy: [{ teamId: sales.id }] }).expect(403);
    await sam.agent.get(`/v1/plugins/accounts/${samOwn}/owner-change?to=workspace`).expect(403);

    const id = await connect(dana, { provider: 'notion', owner: 'me' }, 'dana@acme.example');
    await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ rules: { read: 'ask' } }).expect(200);
    const danaRoutine = await routineUsing(dana, id, 'Morning digest', general.id);
    // Owners and admins count as in every team: nothing of Dana's stops.
    const preview = (await dana.agent.get(`/v1/plugins/accounts/${id}/owner-change?to=workspace&teams=${sales.id}`).expect(200)).body;
    expect(preview).toEqual({ to: 'workspace', teamsLosing: [], routines: [], approvals: 0, lookups: [] });

    await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'workspace' }).expect(400);
    await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'workspace', usedBy: [] }).expect(400);
    const shared = (await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'workspace', usedBy: [{ teamId: sales.id }] }).expect(200)).body;
    expect(shared).toMatchObject({ id, name: "Dana's Notion", owner: { kind: 'workspace' }, usedBy: [{ teamId: sales.id, name: 'Sales', folder: null }] });
    expect(shared.abilities.find((ability: Json) => ability.id === 'read').rule).toBe('ask');
    expect(fake.accounts.get(id)!.owner).toBe('workspace');
    expect((await dana.agent.get(`/v1/routines/${danaRoutine}`).expect(200)).body.state).toBe('active');
    // Sales sees it now; Casey (not in Sales) doesn't.
    expect((await sam.agent.get(`/v1/plugins/accounts/${id}`).expect(200)).body).toMatchObject({ owner: { kind: 'workspace' }, canManage: false });
    await casey.agent.get(`/v1/plugins/accounts/${id}`).expect(404);

    // Already the workspace's: `owner` with `usedBy` changes who uses it only.
    const wider = (await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'workspace', usedBy: [{ teamId: general.id }] }).expect(200)).body;
    expect(wider.usedBy).toEqual([{ teamId: general.id, name: 'General', folder: null }]);
    await casey.agent.get(`/v1/plugins/accounts/${id}`).expect(200);
  });

  it('lets the member who connected a shared account take it as their own, and pauses an admin’s routine that loses it', async () => {
    const id = await connect(dana, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: sales.id }] }, 'pipeline@acme.example');
    // Connected by Sam when Sam was an admin.
    await t.db.query(`UPDATE plugin_accounts SET created_by = $2 WHERE id = $1`, [id, sam.userId]);
    const danaRoutine = await routineUsing(dana, id, 'Quarter close', sales.id);
    await casey.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'me' }).expect(404);
    const mine = (await sam.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'me' }).expect(200)).body;
    expect(mine).toMatchObject({ owner: { kind: 'person', userId: sam.userId } });
    expect((await dana.agent.get(`/v1/routines/${danaRoutine}`).expect(200)).body).toMatchObject({ state: 'paused', pausedReason: 'lost_access' });
    // Back to the team: Sam is a member now, so only an owner or admin could; Sam's own is Sam's to give.
    await sam.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'workspace', usedBy: [{ teamId: sales.id }] }).expect(403);
    await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'workspace', usedBy: [{ teamId: sales.id }] }).expect(403);
  });

  it('changes nothing when the connect service refuses, and refuses a disconnected account', async () => {
    const id = await connect(dana, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: general.id }] }, 'ops@acme.example');
    fake.failNextOwnerChange = { status: 409, code: 'conflict', details: { reason: 'bound_in_workspace' } };
    const refused = (await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'me' }).expect(409)).body;
    expect(refused.error).toMatchObject({ reason: 'bound_in_workspace' });
    expect((await t.db.query(`SELECT owner_kind FROM plugin_accounts WHERE id = $1`, [id])).rows[0].owner_kind).toBe('workspace');
    expect((await t.db.query(`SELECT count(*)::int AS n FROM plugin_account_access WHERE account_id = $1`, [id])).rows[0].n).toBe(1);
    expect(fake.accounts.get(id)!.owner).toBe('workspace');

    await t.db.query(`UPDATE plugin_accounts SET status = 'disconnected' WHERE id = $1`, [id]);
    expect((await dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'me' }).expect(409)).body.error).toMatchObject({ reason: 'disconnected' });
  });

  it('moves nothing with an API key, either way (contracts/plugins.md, "With an API key")', async () => {
    const key = (await dana.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Scripts' }).expect(201)).body.key as string;
    const change = (id: string, body: Json) => dana.agent.patch(`/v1/plugins/accounts/${id}`).set('authorization', `Bearer ${key}`).send(body);
    const refused = { error: { code: 'forbidden', message: "An API key can't give agents more. Sign in and change it in Otterflo." } };
    const shared = await connect(dana, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: sales.id }] }, 'launch@acme.example');
    const own = await connect(dana, { provider: 'notion', owner: 'me' }, 'dana.notes@acme.example');
    const moves = fake.ownerChanges.length;

    expect((await change(shared, { owner: 'me' }).expect(403)).body).toEqual(refused);
    expect((await change(own, { owner: 'workspace', usedBy: [{ teamId: sales.id }] }).expect(403)).body).toEqual(refused);
    // Nothing moved, here or at the connect service.
    expect(fake.ownerChanges).toHaveLength(moves);
    expect((await t.db.query(`SELECT owner_kind FROM plugin_accounts WHERE id = ANY($1::uuid[]) ORDER BY owner_kind`, [[shared, own]])).rows).toEqual([{ owner_kind: 'person' }, { owner_kind: 'workspace' }]);
    // Whose it is already changes nothing.
    expect((await change(shared, { owner: 'workspace', usedBy: [{ teamId: sales.id }] }).expect(200)).body).toMatchObject({ owner: { kind: 'workspace' } });
    expect((await change(own, { owner: 'me', name: 'Dana notes' }).expect(200)).body).toMatchObject({ name: 'Dana notes', owner: { kind: 'person' } });
    // Signed in, one request moves it and changes the rest.
    const moved = (await dana.agent.patch(`/v1/plugins/accounts/${shared}`).send({ owner: 'me', name: 'Dana launch', rules: { change: 'off' } }).expect(200)).body;
    expect(moved).toMatchObject({ name: 'Dana launch', owner: { kind: 'person', userId: dana.userId } });
    expect(moved.abilities.find((ability: Json) => ability.id === 'change').rule).toBe('off');
  });

  it("doesn't take an account that became someone else's own at the same moment", async () => {
    const id = await connect(dana, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: sales.id }] }, 'events@acme.example');
    const { connect: service } = await cloudOf(t);
    const answer = await savedMeanwhile(
      t,
      `SELECT 1 FROM plugin_accounts WHERE id = '${id}' FOR UPDATE`,
      (db) => db.query(`UPDATE plugin_accounts SET owner_kind = 'person', owner_user_id = $2 WHERE id = $1`, [id, alex.userId]),
      () => dana.agent.patch(`/v1/plugins/accounts/${id}`).send({ owner: 'me' }),
    );
    expect(answer.status).toBe(403);
    expect((await t.db.query(`SELECT owner_user_id FROM plugin_accounts WHERE id = $1`, [id])).rows[0].owner_user_id).toBe(alex.userId);
    // The connect service has whose it is now, not whose it nearly was.
    expect(fake.accounts.get(id)!.owner).toBe(await service.ownerTag(ws, 'person', alex.userId));
  });
});
