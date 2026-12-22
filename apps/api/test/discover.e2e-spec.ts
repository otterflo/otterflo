// Discover end to end (contracts/lookups.md, "5. Discover"): the catalog's marketplace fields and
// Popular, requests with a team folder and a reason, declining them, an app's page, the Connected
// tab with Remind, and Request an app as hosted feedback. The fake Otterflo Cloud plays the connect
// service.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FeedbackService } from '../src/feedback/services/feedback.service.js';
import { linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

const ADMIN_EMAIL = serverAdminEmail();
const KEY = 'ofck_test_discover_0001abcd';
type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const path = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

describe('Discover (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let dana: Person;
  let sam: Person;
  let ws: string;
  let marketing: Json;
  let engineering: Json;
  let request: Json;

  const join = async (person: Person, role: string) => {
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [ws, person.userId, role]);
    return person;
  };
  const connect = async (person: Person, body: Json, account: string): Promise<string> => {
    const flow = (await person.agent.post(`/v1/workspaces/${ws}/plugins/accounts/connect`).send(body).expect(201)).body as Json;
    const tab = await t.browser().get(`${path(flow.url)}?account=${encodeURIComponent(account)}`).expect(302);
    await t.browser().get(path(tab.headers.location!)).expect(302);
    return ((await person.agent.get(`/v1/plugins/connect-flows/${flow.id}`).expect(200)).body as Json).account.id as string;
  };
  const catalog = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/plugins/catalog`).expect(200)).body as Json;
  const entry = async (person: Person, provider: string) => ((await catalog(person)).entries as Json[]).find((candidate) => candidate.provider === provider)!;
  const app = async (person: Person, provider: string, query = '') => (await person.agent.get(`/v1/workspaces/${ws}/plugins/catalog/${provider}${query}`).expect(200)).body as Json;
  const connected = async (person: Person) => ((await person.agent.get(`/v1/workspaces/${ws}/plugins/connected`).expect(200)).body as Json).rows as Json[];

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', IMAP_PLUGIN: 'fake', SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    dana = await join(await t.signUp('Dana Brooks'), 'admin');
    sam = await join(await t.signUp('Sam Taylor'), 'member');
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'orange' }).expect(201)).body;
    engineering = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'indigo' }).expect(201)).body;
    await alex.agent.post(`/v1/workspaces/${ws}/teams/${marketing.id}/members`).send({ userId: sam.userId }).expect(204);
    await resetCloud(t);
    await linkWithKey(await signUpWith(t, 'Jordan Carter', ADMIN_EMAIL), KEY, { models: false });
  });

  afterAll(async () => {
    await t?.close();
  });

  it('gives each catalog entry its marketplace category, tool count and the lookups it answers, and the categories with counts', async () => {
    const answer = await catalog(alex);
    const byProvider = new Map((answer.entries as Json[]).map((candidate) => [candidate.provider, candidate]));
    expect(byProvider.get('notion')).toMatchObject({ category: 'files_documents', canAnswer: [], requested: { open: 0, teams: [], mine: false, by: [] } });
    expect(byProvider.get('notion')!.toolCount).toBe(byProvider.get('notion')!.counts.reads + byProvider.get('notion')!.counts.changes);
    expect(byProvider.get('github')).toMatchObject({ category: 'developer_tools' });
    expect(byProvider.get('postgres')).toMatchObject({ category: 'data_analytics', toolCount: 3 });
    expect(byProvider.get('sample-app')).toMatchObject({ category: 'other' });
    expect(answer.categories[0]).toEqual({ id: 'lookups', title: 'Built-in Lookups', count: 50 });
    expect(answer.categories).toEqual(expect.arrayContaining([{ id: 'files_documents', title: 'Files/Documents', count: 1 }, { id: 'hr_recruiting', title: 'HR/Recruiting', count: 0 }]));
    expect(answer.popular).toEqual([]);
  });

  it('takes a request with a team folder the person is in and why, and shows it to owners and admins', async () => {
    await sam.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'notion', teamId: engineering.id }).expect(400);
    await sam.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'notion', reason: 'x'.repeat(281) }).expect(400);
    request = (
      await sam.agent
        .post(`/v1/workspaces/${ws}/plugins/requests`)
        .send({ provider: 'notion', teamId: marketing.id, reason: 'So the weekly report agent can read the launch plan.' })
        .expect(201)
    ).body;
    expect(request).toMatchObject({ team: { teamId: marketing.id, name: 'Marketing' }, reason: 'So the weekly report agent can read the launch plan.', declinedAt: null, declinedBy: null });

    expect((await entry(alex, 'notion')).requested).toEqual({ open: 1, teams: [{ teamId: marketing.id, name: 'Marketing' }], mine: false, by: [{ userId: sam.userId, name: 'Sam Taylor' }] });
    expect((await entry(sam, 'notion')).requested).toMatchObject({ open: 1, mine: true });
    expect((await entry(dana, 'notion')).requested.open).toBe(1);
    expect((await catalog(alex)).popular).toEqual(['notion']);
  });

  it("serves an app's page: what agents can do, how people connect, its open requests", async () => {
    const page = await app(alex, 'notion');
    expect(page.entry).toMatchObject({ provider: 'notion', category: 'files_documents' });
    expect(page.summary).toBe('Docs and wikis');
    expect(page.madeBy).toBe('Notion');
    expect(page.connect).toEqual({ modes: ['shared', 'each_person'], signIn: 'provider' });
    expect(page.apis.reads.total).toBeGreaterThan(0);
    expect(page.apis.reads.rule).toBe('allowed');
    expect(page.apis.changes.rule).toBe('ask');
    expect(page.canAnswer).toEqual([]);
    expect(page.requests.map((item: Json) => item.id)).toEqual([request.id]);
    expect(page.connectedSummary).toBeNull();

    const github = await app(alex, 'github');
    expect(github.connect).toEqual({ modes: ['shared'], signIn: 'install' });
    expect(github.apis.changes.items.map((item: Json) => item.api)).toContain('git_push');
    await alex.agent.get(`/v1/workspaces/${ws}/plugins/catalog/not-offered`).expect(404);
  });

  it('lets an owner or admin decline a request: it leaves the Inbox, and the person sees Declined', async () => {
    await sam.agent.post(`/v1/workspaces/${ws}/plugins/requests/${request.id}/decline`).expect(403);
    const declined = (await dana.agent.post(`/v1/workspaces/${ws}/plugins/requests/${request.id}/decline`).expect(200)).body as Json;
    expect(declined).toMatchObject({ id: request.id, declinedBy: { userId: dana.userId, name: 'Dana Brooks' } });
    expect(declined.declinedAt).toEqual(expect.any(String));
    await dana.agent.post(`/v1/workspaces/${ws}/plugins/requests/00000000-0000-4000-8000-000000000000/decline`).expect(404);

    expect((await alex.agent.get(`/v1/workspaces/${ws}/inbox/plugin-requests?status=open`).expect(200)).body).toEqual([]);
    expect((await entry(alex, 'notion')).requested.open).toBe(0);
    expect((await app(alex, 'notion')).requests).toEqual([]);
    expect((await app(sam, 'notion')).requests).toEqual([expect.objectContaining({ id: request.id, declinedAt: expect.any(String) })]);

    // Asking again opens it again.
    const again = (await sam.agent.post(`/v1/workspaces/${ws}/plugins/requests`).send({ provider: 'notion', teamId: marketing.id }).expect(201)).body as Json;
    expect(again).toMatchObject({ id: request.id, declinedAt: null, reason: null });
  });

  it('lists what is connected: a shared account, then each person’s, with Remind for who needs to sign in again', async () => {
    const shared = await connect(alex, { provider: 'notion', owner: 'workspace', usedBy: [{ teamId: marketing.id, folder: null }] }, 'acme@acme.example');
    let rows = await connected(alex);
    expect(rows).toEqual([
      expect.objectContaining({
        provider: 'notion',
        kind: 'account',
        who: { mode: 'shared', account: { accountId: shared, name: 'Acme Notion', handle: 'acme@acme.example', ownerName: 'Alex Morgan' } },
        teams: [{ teamId: marketing.id, name: 'Marketing' }],
        allTeams: false,
        weekCalls: 0,
        status: 'connected',
        answers: [],
        accountIds: [shared],
      }),
    ]);
    expect((await app(alex, 'notion')).connectedSummary).toMatchObject({ provider: 'notion', status: 'connected' });

    // A lookup switched to the account: its row answers it, until the lookup is on again.
    await alex.agent.put(`/v1/workspaces/${ws}/lookups/company_lookup`).send({ on: false, answeredBy: { accountId: shared } }).expect(200);
    expect((await connected(alex))[0].answers).toEqual([{ lookup: 'company_lookup', title: 'Look up a company' }]);
    await alex.agent.put(`/v1/workspaces/${ws}/lookups/company_lookup`).send({ on: true }).expect(200);
    expect((await connected(alex))[0].answers).toEqual([]);

    // Unused for 30 days: connected long ago, no call since.
    await t.db.query(`UPDATE "plugin_accounts" SET "created_at" = now() - interval '40 days' WHERE "id" = $1`, [shared]);
    expect((await connected(alex))[0]).toMatchObject({ status: 'unused' });

    // Needing a reconnect still shows, as needing attention; disconnected isn't connected anywhere on Discover.
    await t.db.query(`UPDATE "plugin_accounts" SET "status" = 'needs_reconnect' WHERE "id" = $1`, [shared]);
    expect(await connected(alex)).toEqual([expect.objectContaining({ provider: 'notion', accountIds: [shared], status: 'needs_attention' })]);
    expect((await entry(alex, 'notion')).connected).toBe(1);
    await t.db.query(`UPDATE "plugin_accounts" SET "status" = 'disconnected' WHERE "id" = $1`, [shared]);
    expect(await connected(alex)).toEqual([]);
    expect((await entry(alex, 'notion')).connected).toBe(0);
    expect((await app(alex, 'notion')).connectedSummary).toBeNull();
    const umbrella = ((await alex.agent.get(`/v1/workspaces/${ws}/plugins`).expect(200)).body as Json).plugins as Json[];
    expect(umbrella.find((plugin) => plugin.id === shared)).toMatchObject({ status: 'disconnected' });
    await t.db.query(`UPDATE "plugin_accounts" SET "status" = 'connected' WHERE "id" = $1`, [shared]);

    await alex.agent.put(`/v1/workspaces/${ws}/teams/${marketing.id}/plugins/notion`).send({ mode: 'each_person' }).expect(200);
    const samsOwn = await connect(sam, { provider: 'notion', owner: 'me' }, 'sam@acme.example');
    await t.db.query(`UPDATE "plugin_accounts" SET "status" = 'needs_reconnect' WHERE "id" = $1`, [samsOwn]);
    rows = await connected(alex);
    expect(rows[0]).toMatchObject({ provider: 'notion', who: { mode: 'each_person', signedIn: 0, needSignIn: 1 }, teams: [{ teamId: marketing.id, name: 'Marketing' }], status: 'needs_attention' });

    await sam.agent.post(`/v1/workspaces/${ws}/plugins/providers/notion/remind`).expect(403);
    expect((await alex.agent.post(`/v1/workspaces/${ws}/plugins/providers/notion/remind`).expect(200)).body).toEqual({ reminded: 1 });
    await dana.agent.post(`/v1/workspaces/${ws}/plugins/providers/notion/remind`).expect(429);
    const nudges = ((await sam.agent.get(`/v1/workspaces/${ws}/plugins/nudges`).expect(200)).body as Json).nudges as Json[];
    expect(nudges).toEqual([
      expect.objectContaining({ provider: 'notion', teamId: marketing.id, accountId: samsOwn, reminder: { by: { userId: alex.userId, name: 'Alex Morgan' }, at: expect.any(String) } }),
    ]);
    const alexNudges = ((await alex.agent.get(`/v1/workspaces/${ws}/plugins/nudges`).expect(200)).body as Json).nudges as Json[];
    expect(alexNudges.every((nudge) => !nudge.reminder)).toBe(true);
  });
});

describe('Request an app on hosted Otterflo (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', OTTERFLO_CLOUD_SERVICE_TOKEN: 'e2e-hosted-service-token', SERVER_ADMIN_EMAILS: ADMIN_EMAIL } });
  });
  afterAll(async () => {
    await t?.app.get(FeedbackService).settled();
    await t?.close();
  });

  it('keeps an app request as feedback of its own kind', async () => {
    const alex = await t.signUp('Alex Morgan');
    const acme = await t.createWorkspace(alex.agent, 'Acme');
    const res = await alex.agent
      .post('/v1/feedback')
      .send({ kind: 'app_request', message: 'Pipedrive: our sales team lives in it', workspaceId: acme.id, page: null, appVersion: null, screenshot: null, consoleNote: null })
      .expect(201);
    const row = (await t.db.query(`SELECT "kind", "message" FROM "feedback" WHERE "id" = $1`, [res.body.id])).rows[0];
    expect(row).toEqual({ kind: 'app_request', message: 'Pipedrive: our sales team lives in it' });
  });
});
