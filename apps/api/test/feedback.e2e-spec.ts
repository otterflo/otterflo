// Feedback from the Help menu on hosted Otterflo (contracts/product-api.md, "Feedback (hosted)"), and the Reply-To of
// every email ("Reply-To"). Hosted mode on the fake cloud; emails go to MailService's outbox, never a mail server.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FeedbackService } from '../src/feedback/services/feedback.service.js';
import { MailService } from '../src/mail/services/mail.service.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const ALERTS = 'alerts@otterflo.example';
const OPERATOR = `operator.${Date.now().toString(36)}@otterflo.example`;
// The smallest PNG there is: 1×1, transparent.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe('feedback on hosted Otterflo (e2e)', () => {
  let t: TestApp;
  let mail: MailService;
  let alex: Person;
  let acme: { id: string; slug: string };

  beforeAll(async () => {
    t = await startTestApp({
      env: { OTTERFLO_CLOUD: 'fake', OTTERFLO_CLOUD_SERVICE_TOKEN: 'e2e-hosted-service-token', SERVER_ADMIN_EMAILS: OPERATOR, ALERTS_EMAIL: ALERTS },
    });
    mail = t.app.get(MailService);
    alex = await t.signUp('Alex Morgan');
    acme = await t.createWorkspace(alex.agent, 'Acme');
  });
  afterAll(async () => {
    await t?.app.get(FeedbackService).settled();
    await t?.close();
  });

  it('keeps a bug report with what the person attached, and emails it to the inbox with Reply-To the person', async () => {
    const res = await alex.agent
      .post('/v1/feedback')
      .send({
        kind: 'bug',
        message: '  The chat stopped answering after I attached a PDF.  ',
        workspaceId: acme.id,
        page: `/w/${acme.slug}/chats/3f1c?token=secret-token#reply`,
        appVersion: '0.20.0',
        screenshot: { mediaType: 'image/png', data: PNG.toString('base64') },
        consoleNote: "TypeError: Cannot read properties of undefined (reading 'id')",
      })
      .expect(201);
    expect(res.body).toEqual({ id: expect.any(String), createdAt: expect.any(String) });

    const row = (await t.db.query(`SELECT * FROM "feedback" WHERE "id" = $1`, [res.body.id])).rows[0];
    expect(row).toMatchObject({
      kind: 'bug',
      user_id: alex.userId,
      workspace_id: acme.id,
      message: 'The chat stopped answering after I attached a PDF.',
      page: `/w/${acme.slug}/chats/3f1c`,
      app_version: '0.20.0',
      screenshot_type: 'image/png',
      console_note: "TypeError: Cannot read properties of undefined (reading 'id')",
    });
    expect(Buffer.compare(row.screenshot, PNG)).toBe(0);

    const sent = await eventually(async () => mail.outbox.find((message) => message.to === ALERTS && message.text.includes(res.body.id)));
    expect(sent.subject).toBe('Bug report from Alex Morgan (Acme)');
    expect(sent.replyTo).toBe(alex.email);
    expect(sent.text).toContain('The chat stopped answering after I attached a PDF.');
    expect(sent.text).toContain(`Page: /w/${acme.slug}/chats/3f1c`);
    expect(sent.text).not.toContain('secret-token');
    expect(sent.attachments).toEqual([{ filename: 'screenshot.png', content: PNG, contentType: 'image/png' }]);
    await eventually(async () => ((await t.db.query(`SELECT "emailed_at" FROM "feedback" WHERE "id" = $1`, [res.body.id])).rows[0]?.emailed_at ? true : undefined));
  });

  it('takes feedback without a workspace or anything attached', async () => {
    const res = await alex.agent.post('/v1/feedback').send({ kind: 'feedback', message: 'I love the halftone sea.' }).expect(201);
    const sent = await eventually(async () => mail.outbox.find((message) => message.text.includes(res.body.id)));
    expect(sent.subject).toBe('Feedback from Alex Morgan');
    expect(sent.attachments).toEqual([]);
  });

  it("refuses what's outside the rules, another person's workspace, and API keys", async () => {
    await alex.agent.post('/v1/feedback').send({ kind: 'bug', message: '   ' }).expect(400);
    await alex.agent.post('/v1/feedback').send({ kind: 'praise', message: 'Hi' }).expect(400);
    await alex.agent.post('/v1/feedback').send({ kind: 'bug', message: 'Hi', extra: true }).expect(400);
    const wrong = await alex.agent
      .post('/v1/feedback')
      .send({ kind: 'bug', message: 'Hi', screenshot: { mediaType: 'image/jpeg', data: PNG.toString('base64') } })
      .expect(400);
    expect(wrong.body.error.message).toBe("The screenshot isn't a JPEG picture.");
    await alex.agent.post('/v1/feedback').send({ kind: 'bug', message: 'Hi', screenshot: { mediaType: 'image/gif', data: PNG.toString('base64') } }).expect(400);

    const sam = await t.signUp('Sam Taylor');
    const globex = await t.createWorkspace(sam.agent, 'Globex');
    await alex.agent.post('/v1/feedback').send({ kind: 'bug', message: 'Hi', workspaceId: globex.id }).expect(404);

    const key = (await alex.agent.post(`/v1/workspaces/${acme.id}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    await request(t.url).post('/v1/feedback').set('authorization', `Bearer ${key}`).send({ kind: 'bug', message: 'Hi' }).expect(403);
    await request(t.url).post('/v1/feedback').send({ kind: 'bug', message: 'Hi' }).expect(401);
  });

  it('takes 10 an hour from one person', async () => {
    const dana = await t.signUp('Dana Brooks');
    for (let i = 0; i < 10; i++) await dana.agent.post('/v1/feedback').send({ kind: 'support', message: `Question ${i + 1}` }).expect(201);
    const refused = await dana.agent.post('/v1/feedback').send({ kind: 'support', message: 'One more' }).expect(429);
    expect(refused.body.error).toMatchObject({ code: 'rate_limited', retryAfter: expect.any(Number) });
    expect(refused.body.error.retryAfter).toBeGreaterThan(3500);
  });

  it("goes with the person's account, and stays without its workspace", async () => {
    const jordan = await t.signUp('Jordan Carter');
    const ws = await t.createWorkspace(jordan.agent, 'Initech');
    const kept = (await jordan.agent.post('/v1/feedback').send({ kind: 'bug', message: 'Gone soon', workspaceId: ws.id }).expect(201)).body.id;
    await t.app.get(FeedbackService).settled();
    await t.db.query(`DELETE FROM "workspaces" WHERE "id" = $1`, [ws.id]);
    expect((await t.db.query(`SELECT "workspace_id" FROM "feedback" WHERE "id" = $1`, [kept])).rows).toEqual([{ workspace_id: null }]);
    await t.db.query(`DELETE FROM "users" WHERE "id" = $1`, [jordan.userId]);
    expect((await t.db.query(`SELECT 1 FROM "feedback" WHERE "id" = $1`, [kept])).rowCount).toBe(0);
  });

  it("puts the deployment's Reply-To on every other email, an invitation's too", async () => {
    await alex.agent.post(`/v1/workspaces/${acme.id}/invitations`).send({ email: 'casey@acme.example', role: 'member' }).expect(201);
    const invitation = mail.outbox.find((message) => message.to === 'casey@acme.example');
    expect(invitation?.replyTo).toBe(ALERTS);
  });

  it('tells the person whether they are a server admin', async () => {
    expect((await alex.agent.get('/v1/me').expect(200)).body.serverAdmin).toBe(false);
  });
});
