// Billing on a self-hosted server, stream B2 (contracts/plans-and-billing.md): no Settings › Billing (the account's
// plan is managed on app.otterflo.com), the linked account's plan and features from the link and `instance.updated`,
// gating nothing, and editors reported by a tag only this server knows, only while linked. Hosted's billing is in
// billing.e2e-spec.ts. No test calls Otterflo Cloud or Stripe.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith } from './setup/cloud.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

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

describe('billing on a self-hosted server (e2e)', () => {
  let t: TestApp;
  let cloud: Awaited<ReturnType<typeof cloudOf>>;
  let seats: Awaited<ReturnType<typeof billingOf>>['seats'];
  let admin: Awaited<ReturnType<typeof signUpWith>>;
  let ws: string;
  const ADMIN = serverAdminEmail();

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', SERVER_ADMIN_EMAILS: ADMIN } });
    await resetCloud(t);
    cloud = await cloudOf(t);
    seats = (await billingOf(t)).seats;
    seats.fake?.reset();
    admin = await signUpWith(t, 'Alex Morgan', ADMIN);
    ws = (await t.createWorkspace(admin.agent, 'Acme')).id;
    await admin.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0123456789' }).expect(201);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('has no Settings › Billing, and without a link no plan and nothing gated', async () => {
    await admin.agent.get(`/v1/workspaces/${ws}/billing`).expect(404);
    await admin.agent.get('/v1/billing/plans').expect(404);
    expect((await admin.agent.get(`/v1/workspaces/${ws}/plan`).expect(200)).body).toEqual({ plan: null, status: null, gated: false, manageUrl: null });
    // Without a link, no editor is kept.
    await startRun(admin, ws);
    expect((await t.db.query(`SELECT 1 FROM editor_days WHERE workspace_id = $1`, [ws])).rowCount).toBe(0);
  });

  it("shows the linked account's plan and features, gating nothing, and reports editors by a tag only this server knows", async () => {
    await linkWithKey(admin, undefined, { models: false });
    expect((await admin.agent.get(`/v1/workspaces/${ws}/plan`).expect(200)).body).toEqual({
      plan: { id: 'team', name: 'Team', features: [] },
      status: null,
      gated: false,
      manageUrl: 'https://app.otterflo.com/account/billing',
    });
    const instanceId = (await t.db.query(`SELECT instance_id FROM cloud_links`)).rows[0].instance_id as string;
    cloud.fake.setPlan(instanceId, { id: 'business', name: 'Business', features: ['audit_log', 'saml_sso'] });
    await cloud.events.pollOnce();
    expect((await admin.agent.get(`/v1/workspaces/${ws}/plan`).expect(200)).body.plan).toEqual({ id: 'business', name: 'Business', features: ['audit_log', 'saml_sso'] });

    await startRun(admin, ws);
    await seats.flush();
    const records = seats.fake!.records.filter((record) => record.workspaceId === ws);
    expect(records).toHaveLength(1);
    expect(records[0]!.editor).toMatch(/^server-person:[A-Za-z0-9_-]{32}$/);
    expect(records[0]!.editor).not.toContain(admin.userId);
  });
});
