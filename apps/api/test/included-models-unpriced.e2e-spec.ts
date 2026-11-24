// Included models without a price (contracts/agent-runs.md, "Model resolution and included models";
// contracts/spend.md, "Included AI"): the spend caps only hold when every included run is priced, so
// an included model the runner's table doesn't price and the operator didn't price never starts,
// whatever starts it: onboarding, a chat message, a task run or an automation. Invented names only.
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

// Set before the app starts: no INCLUDED_PRICE_*, and scripted-model isn't in the runner's table.
Object.assign(process.env, {
  AGENTS_SERVICE_TOKEN: 'e2e-agents-service-token',
  INCLUDED_MODELS_PROVIDER: 'openai-compatible',
  INCLUDED_MODELS_BASE_URL: 'http://127.0.0.1:9999/v1',
  INCLUDED_MODELS: 'scripted-model',
});

type Json = Record<string, any>;

describe('included models without a price (e2e)', () => {
  let t: TestApp;
  let outbox: Array<{ to: string; subject: string }>;
  let agent: request.Agent;
  let ws: string;

  const unpriced = (body: Json) =>
    expect(body.error).toMatchObject({
      code: 'model_unpriced',
      message: expect.stringContaining("scripted-model is one of this deployment's included models but has no price"),
      provider: 'openai-compatible',
      model: 'scripted-model',
    });

  beforeAll(async () => {
    t = await startTestApp();
    const { MailService } = await import('../src/mail/services/mail.service.js');
    outbox = t.app.get(MailService).outbox;
    agent = t.browser();
    const email = 'owner@unpriced.example';
    await agent.post('/api/auth/email-otp/send-verification-otp').send({ email, type: 'sign-in' }).expect(200);
    const code = await eventually(async () => /^(\d{6})/.exec(outbox.find((message) => message.to === email)?.subject ?? '')?.[1]);
    await agent.post('/api/auth/sign-in/email-otp').send({ email, otp: code, name: 'Fern Owner' }).expect(200);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('onboarding treats the workspace as having no model, and starts nothing', async () => {
    const confirmed = (await agent.post('/v1/onboarding/company').send({ name: 'Unpriced Studio' }).expect(201)).body as Json;
    ws = confirmed.workspaceId;
    expect(confirmed).toMatchObject({ model: { usable: false }, knowledge: { status: 'needs_model', runId: null }, firstResult: { status: 'needs_model', runId: null } });
    expect((await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE workspace_id = $1`, [ws])).rows[0].n).toBe(0);
    const finished = (await agent.post(`/v1/workspaces/${ws}/onboarding/finish`).expect(200)).body as Json;
    expect(finished.firstResult).toMatchObject({ status: 'skipped', reason: 'no_model' });
  });

  it('refuses a chat message’s run at start', async () => {
    const chat = (await agent.post(`/v1/workspaces/${ws}/chats`).send({}).expect(201)).body.id as string;
    unpriced((await agent.post(`/v1/chats/${chat}/messages`).send({ content: 'Hello', agent: { id: 'otterflo' } }).expect(400)).body);
  });

  it('refuses a task run at start', async () => {
    const team = (await agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body.id as string;
    const task = (await agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: team, title: 'Draft the launch post' }).expect(201)).body.id as string;
    unpriced((await agent.post(`/v1/tasks/${task}/runs`).send({ agent: 'otterflo' }).expect(400)).body);
  });

  it('refuses an automation’s run: its firing fails to start', async () => {
    const general = ((await agent.get(`/v1/workspaces/${ws}/teams`).expect(200)).body as Json[]).find((team) => team.isGeneral)!.id as string;
    const automation = (
      await agent
        .post(`/v1/workspaces/${ws}/automations`)
        .send({ name: 'Morning note', folder: { teamId: general }, instruction: 'Write a morning note.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1', timeZone: 'UTC' }] })
        .expect(201)
    ).body as Json;
    const fired = await agent.post(`/v1/automations/${automation.id}/run`);
    const firing = (await eventually(async () => {
      const list = (await agent.get(`/v1/automations/${automation.id}/firings`).expect(200)).body as Json[];
      return list[0] && list[0].status !== 'pending' ? list[0] : undefined;
    })) as Json;
    expect([fired.status, firing.status]).toEqual([202, 'failed_to_start']);
    expect(firing.error).toContain('has no price');
    expect(firing.run).toBeNull();
    expect((await t.db.query(`SELECT count(*)::int AS n FROM runs WHERE workspace_id = $1`, [ws])).rows[0].n).toBe(0);
  });
});
