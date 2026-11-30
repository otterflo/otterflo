// Billing, stream B2 (contracts/plans-and-billing.md; contracts/product-api.md, "Billing (hosted)"): a hosted
// workspace's Settings › Billing through Otterflo Cloud (the fake's billing, as `STRIPE=fake` behaves), owners only
// buying, plans and features from `billing.updated`, and the editors each server reports as seat records. A
// self-hosted server's plan comes from its link and gates nothing. No test calls Otterflo Cloud or Stripe.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf } from './setup/cloud.js';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

async function billingOf(t: TestApp) {
  const { FakeCloudBilling } = await import('../src/billing/lib/fake-cloud-billing.js');
  const { SeatReporter } = await import('../src/seats/services/seat-reporter.service.js');
  const { WorkspacePlansService, featureAllowed } = await import('../src/billing/services/workspace-plans.service.js');
  return { fake: t.app.get(FakeCloudBilling)!, seats: t.app.get(SeatReporter), plans: t.app.get(WorkspacePlansService), featureAllowed };
}

/** A run started for a person: the run's starter is an editor that day. */
async function startRun(who: Person, workspaceId: string): Promise<string> {
  const chatId = (await who.agent.post(`/v1/workspaces/${workspaceId}/chats`).send({}).expect(201)).body.id as string;
  return (await who.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Summarize the week.', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
}

describe('billing on hosted Otterflo (e2e)', () => {
  let t: TestApp;
  let cloud: Awaited<ReturnType<typeof cloudOf>>;
  let billing: Awaited<ReturnType<typeof billingOf>>;
  let alex: Person;
  let sam: Person;
  let ws: string;
  let slug: string;
  const settingsUrl = () => `${WEB_ORIGIN}/w/${slug}/settings/billing`;

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', OTTERFLO_CLOUD_SERVICE_TOKEN: 'e2e-hosted-service-token', SERVER_ADMIN_EMAILS: `operator.${randomUUID().slice(0, 8)}@otterflo.example` } });
    cloud = await cloudOf(t);
    billing = await billingOf(t);
    billing.fake.reset();
    alex = await t.signUp('Alex Morgan');
    sam = await t.signUp('Sam Taylor');
    const made = await t.createWorkspace(alex.agent, 'Acme');
    ws = made.id;
    slug = made.slug;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('registers the workspace with its first owner, whose Free storage it counts against', async () => {
    await cloud.cloud.ensureWorkspace(ws, true);
    expect(cloud.fake.instances.get('hosted')!.workspaces.get(ws)).toMatchObject({ name: 'Acme', ownerUserId: alex.userId });
  });

  it('shows the plans, and a Free workspace to its members, the allowances the viewer’s own', async () => {
    const plans = (await sam.agent.get('/v1/billing/plans').expect(200)).body as Json;
    expect(plans.mode).toBe('billing');
    expect(plans.plans.map((plan: Json) => plan.id)).toEqual(['free', 'pro', 'team', 'business', 'enterprise']);

    const mine = (await alex.agent.get(`/v1/workspaces/${ws}/billing`).expect(200)).body as Json;
    expect(mine).toMatchObject({ mode: 'billing', payer: { kind: 'hosted_person', id: alex.userId }, plan: { id: 'free', status: 'free' }, credit: { canBuy: false }, canManage: true });
    const theirs = (await sam.agent.get(`/v1/workspaces/${ws}/billing`).expect(200)).body as Json;
    expect(theirs).toMatchObject({ payer: { kind: 'hosted_person', id: sam.userId }, canManage: false });

    expect((await sam.agent.get(`/v1/workspaces/${ws}/plan`).expect(200)).body).toEqual({
      plan: { id: 'free', name: 'Free', features: [] },
      status: 'free',
      gated: true,
      manageUrl: settingsUrl(),
    });
    // Someone outside the workspace learns nothing.
    const outsider = await t.signUp('Dana Brooks');
    await outsider.agent.get(`/v1/workspaces/${ws}/billing`).expect(404);
  });

  it('lets only owners buy, and Free buys no credit', async () => {
    const owners = "Only the workspace's owners can change its plan or buy credit.";
    expect((await sam.agent.post(`/v1/workspaces/${ws}/billing/checkout`).send({ kind: 'subscription', plan: 'team', interval: 'month' }).expect(403)).body.error.message).toBe(owners);
    await sam.agent.put(`/v1/workspaces/${ws}/billing/plan`).send({ plan: 'pro', interval: 'month' }).expect(403);
    await sam.agent.post(`/v1/workspaces/${ws}/billing/portal`).expect(403);
    await sam.agent.put(`/v1/workspaces/${ws}/billing/credit/auto-top-up`).send({ on: true }).expect(403);
    // An owner's API key reads, and changes nothing.
    const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    await t.browser().get(`/v1/workspaces/${ws}/billing`).set('Authorization', `Bearer ${key}`).expect(200);
    await t.browser().post(`/v1/workspaces/${ws}/billing/checkout`).set('Authorization', `Bearer ${key}`).send({ kind: 'credit', blocks: 1 }).expect(403);

    const credit = await alex.agent.post(`/v1/workspaces/${ws}/billing/checkout`).send({ kind: 'credit', blocks: 1 }).expect(409);
    expect(credit.body.error).toMatchObject({ code: 'conflict', reason: 'free_cannot_buy_credit' });
    await alex.agent.post(`/v1/workspaces/${ws}/billing/credit/top-ups`).send({ blocks: 1 }).expect(400);
    expect((await alex.agent.post(`/v1/workspaces/${ws}/billing/credit/top-ups`).set('Idempotency-Key', 'k-free').send({ blocks: 1 }).expect(409)).body.error.reason).toBe('free_cannot_buy_credit');
    expect((await alex.agent.put(`/v1/workspaces/${ws}/billing/plan`).send({ plan: 'pro', interval: 'month' }).expect(409)).body.error.reason).toBe('no_subscription');
    expect((await alex.agent.post(`/v1/workspaces/${ws}/billing/portal`).expect(409)).body.error.reason).toBe('no_customer');
    await alex.agent.post(`/v1/workspaces/${ws}/billing/checkout`).send({ kind: 'subscription', plan: 'team' }).expect(400);
  });

  it('subscribes through Checkout, back to Settings › Billing; the plan follows billing.updated', async () => {
    const checkout = (await alex.agent.post(`/v1/workspaces/${ws}/billing/checkout`).send({ kind: 'subscription', plan: 'team', interval: 'month' }).expect(201)).body as Json;
    expect(checkout.url).toMatch(new RegExp(`^${settingsUrl().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\?checkout=success&session=`));
    // What the cloud was sent: the buyer, their email, and the page to come back to.
    expect(cloud.fake.requests.some((request) => request.path === `/v1/billing/workspaces/${ws}/checkout`)).toBe(true);
    await cloud.events.pollOnce();
    expect((await sam.agent.get(`/v1/workspaces/${ws}/plan`).expect(200)).body).toMatchObject({ plan: { id: 'team', name: 'Team', features: [] }, status: 'active' });
    const now = (await alex.agent.get(`/v1/workspaces/${ws}/billing`).expect(200)).body as Json;
    expect(now).toMatchObject({ payer: { kind: 'hosted_workspace', id: ws }, plan: { id: 'team', interval: 'month', status: 'active' }, credit: { canBuy: true }, card: { last4: '4242' } });
    expect((await alex.agent.post(`/v1/workspaces/${ws}/billing/checkout`).send({ kind: 'subscription', plan: 'pro', interval: 'month' }).expect(409)).body.error.reason).toBe('has_subscription');
  });

  it('upgrades at once with Business’s features, and downgrades at the period’s end', async () => {
    const up = (await alex.agent.put(`/v1/workspaces/${ws}/billing/plan`).send({ plan: 'business', interval: 'month' }).expect(200)).body as Json;
    expect(up).toMatchObject({ plan: { id: 'business', scheduledChange: null }, features: ['agent_edit_approvals', 'saml_sso', 'audit_log', 'priority_support'], canManage: true });
    const view = await billing.plans.view(ws, alex.userId);
    expect(view).toMatchObject({ plan: { id: 'business' }, gated: true });
    expect(billing.featureAllowed(view, 'audit_log')).toBe(true);

    const down = (await alex.agent.put(`/v1/workspaces/${ws}/billing/plan`).send({ plan: 'pro', interval: 'month' }).expect(200)).body as Json;
    expect(down.plan).toMatchObject({ id: 'business', scheduledChange: { plan: 'pro', interval: 'month', at: down.plan.periodEnd } });
    // The current plan again clears it.
    expect((await alex.agent.put(`/v1/workspaces/${ws}/billing/plan`).send({ plan: 'business', interval: 'month' }).expect(200)).body.plan.scheduledChange).toBeNull();
  });

  it('buys credit on the saved card once per Idempotency-Key, lists it, and says a decline in plain words', async () => {
    const first = (await alex.agent.post(`/v1/workspaces/${ws}/billing/credit/top-ups`).set('Idempotency-Key', 'top-up-1').send({ blocks: 2 }).expect(201)).body as Json;
    expect(first).toMatchObject({ entry: { amountMicros: 50_000_000, reason: 'top_up' }, credit: { balanceMicros: 50_000_000 } });
    const again = (await alex.agent.post(`/v1/workspaces/${ws}/billing/credit/top-ups`).set('Idempotency-Key', 'top-up-1').send({ blocks: 2 }).expect(201)).body as Json;
    expect(again.entry.id).toBe(first.entry.id);
    const ledger = (await sam.agent.get(`/v1/workspaces/${ws}/billing/credit/ledger?limit=10`).expect(200)).body as Json;
    expect(ledger).toEqual({ entries: [expect.objectContaining({ id: first.entry.id })], next: null });

    billing.fake.declineNext = 'Your card was declined.';
    const declined = await alex.agent.post(`/v1/workspaces/${ws}/billing/credit/top-ups`).set('Idempotency-Key', 'top-up-2').send({ blocks: 1 }).expect(402);
    expect(declined.body.error).toMatchObject({ code: 'payment_failed', message: 'Your card was declined.' });

    expect((await alex.agent.put(`/v1/workspaces/${ws}/billing/credit/auto-top-up`).send({ on: true }).expect(200)).body.credit.autoTopUp).toEqual({ on: true, offReason: null });
    expect((await alex.agent.post(`/v1/workspaces/${ws}/billing/portal`).expect(201)).body.url).toBe(`${settingsUrl()}?portal=fake`);
    const invoices = (await sam.agent.get(`/v1/workspaces/${ws}/billing/invoices`).expect(200)).body.invoices as Json[];
    expect(invoices.length).toBeGreaterThanOrEqual(2);
    expect(invoices[0]).toMatchObject({ status: 'paid', currency: 'usd', hostedUrl: expect.stringMatching(/^https:/) });
  });

  it('counts the people who start runs as editors, never those who only read, and reports them', async () => {
    // Other suites' editors on this database aren't this app's to send.
    await t.db.query(`UPDATE editor_days SET sent_at = now() WHERE sent_at IS NULL AND workspace_id <> $1`, [ws]);
    await startRun(alex, ws);
    await sam.agent.get(`/v1/workspaces/${ws}/billing`).expect(200);
    const rows = (await t.db.query(`SELECT user_id FROM editor_days WHERE workspace_id = $1`, [ws])).rows;
    expect(rows.map((row) => row.user_id)).toEqual([alex.userId]);
    const sent = await billing.seats.flush();
    expect(sent).toMatchObject({ sent: 1, refused: 0 });
    const day = new Date().toISOString().slice(0, 10);
    expect(billing.seats.fake!.records).toEqual([
      { instanceId: 'hosted', workspaceId: ws, editor: `user:${alex.userId}`, day, ref: `editor_day:${ws}:${day}:user:${alex.userId}` },
    ]);
    // Sent once: the next round has nothing.
    expect(await billing.seats.flush()).toMatchObject({ sent: 0 });
    expect((await alex.agent.get(`/v1/workspaces/${ws}/billing`).expect(200)).body.plan.activeEditors).toBe(1);
  });

  it('shows the alpha’s plan while billing is off, and buys nothing', async () => {
    billing.fake.mode = 'alpha';
    try {
      expect((await alex.agent.get(`/v1/workspaces/${ws}/billing`).expect(200)).body).toMatchObject({ mode: 'alpha', plan: { id: 'alpha', name: 'Alpha' }, credit: { canBuy: false } });
      expect((await alex.agent.put(`/v1/workspaces/${ws}/billing/plan`).send({ plan: 'pro', interval: 'month' }).expect(409)).body.error.reason).toBe('billing_off');
    } finally {
      billing.fake.mode = 'billing';
    }
  });

  it('says so when Otterflo Cloud can’t be reached', async () => {
    cloud.fake.down = true;
    try {
      expect((await alex.agent.get(`/v1/workspaces/${ws}/billing`).expect(503)).body.error.code).toBe('unavailable');
    } finally {
      cloud.fake.down = false;
    }
  });
});
