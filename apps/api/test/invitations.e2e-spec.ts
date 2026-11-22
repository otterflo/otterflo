import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MailService } from '../src/mail/services/mail.service.js';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

describe('invitations (e2e)', () => {
  let t: TestApp;
  let mail: MailService;

  beforeAll(async () => {
    t = await startTestApp();
    mail = t.app.get(MailService);
  });
  afterAll(async () => {
    await t?.close();
  });

  it('invites by email; accepting adds the invitee to General and the chosen teams', async () => {
    const owner = await t.signUp('Priya Shah');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Invited');
    const design = (await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Design', color: 'magenta' }).expect(201)).body;
    const ops = (await owner.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Ops', color: 'saffron' }).expect(201)).body;

    const email = `sam.${Date.now()}@example.com`;
    const invited = await owner.agent
      .post(`/v1/workspaces/${workspaceId}/invitations`)
      .send({ email: email.toUpperCase(), role: 'member', teamIds: [design.id, ops.id] })
      .expect(201);
    expect(invited.body).toEqual({
      id: expect.any(String),
      email,
      role: 'member',
      teamIds: [design.id, ops.id],
      status: 'pending',
      expiresAt: expect.any(String),
      createdAt: expect.any(String),
      invitedBy: { userId: owner.userId, name: 'Priya Shah' },
    });
    const days = (new Date(invited.body.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    const sent = mail.outbox.find((m) => m.to === email);
    expect(sent?.subject).toBe('Priya Shah invited you to Invited on Otterflo');
    expect(sent?.text).toContain(`${WEB_ORIGIN}/invite/${invited.body.id}`);

    const pending = await owner.agent.get(`/v1/workspaces/${workspaceId}/invitations`).expect(200);
    expect(pending.body.map((i: { id: string }) => i.id)).toEqual([invited.body.id]);

    // The invitee signs up and accepts with the Better Auth client endpoint.
    const sam = t.browser();
    await sam.post('/api/auth/sign-up/email').send({ name: 'Sam Lee', email, password: 'another-horse-battery' }).expect(200);
    await sam.post('/api/auth/organization/accept-invitation').send({ invitationId: invited.body.id }).expect(200);

    const me = await sam.get('/v1/me').expect(200);
    expect(me.body.workspaces).toEqual([expect.objectContaining({ id: workspaceId, role: 'member' })]);
    expect(me.body.activeWorkspaceId).toBe(workspaceId);
    const teams = (await sam.get(`/v1/workspaces/${workspaceId}/teams`).expect(200)).body as Array<{ name: string; isMember: boolean }>;
    expect(teams.map((x) => [x.name, x.isMember])).toEqual([
      ['General', true],
      ['Design', true],
      ['Ops', true],
    ]);
    expect((await owner.agent.get(`/v1/workspaces/${workspaceId}/invitations`).expect(200)).body).toEqual([]);

    // Inviting a member again is a conflict.
    const again = await owner.agent.post(`/v1/workspaces/${workspaceId}/invitations`).send({ email, role: 'member' }).expect(409);
    expect(again.body.error.code).toBe('conflict');
  });

  it('cancels invitations, and only owners and admins manage them', async () => {
    const owner = await t.signUp('Priya Shah');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Cancelled');
    const invited = (await owner.agent.post(`/v1/workspaces/${workspaceId}/invitations`).send({ email: 'alex@example.com', role: 'admin' }).expect(201)).body;
    expect(invited.teamIds).toEqual([]);

    const member = await t.signUp('Sam Lee');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [workspaceId, member.userId]);
    await member.agent.get(`/v1/workspaces/${workspaceId}/invitations`).expect(403);
    await member.agent.post(`/v1/workspaces/${workspaceId}/invitations`).send({ email: 'x@example.com', role: 'member' }).expect(403);
    await member.agent.delete(`/v1/workspaces/${workspaceId}/invitations/${invited.id}`).expect(403);

    await owner.agent.post(`/v1/workspaces/${workspaceId}/invitations`).send({ email: 'x@example.com', role: 'owner' }).expect(400);
    await owner.agent
      .post(`/v1/workspaces/${workspaceId}/invitations`)
      .send({ email: 'x@example.com', role: 'member', teamIds: ['00000000-0000-4000-8000-000000000000'] })
      .expect(404);

    await owner.agent.delete(`/v1/workspaces/${workspaceId}/invitations/${invited.id}`).expect(204);
    expect((await owner.agent.get(`/v1/workspaces/${workspaceId}/invitations`).expect(200)).body).toEqual([]);
    await owner.agent.delete(`/v1/workspaces/${workspaceId}/invitations/00000000-0000-4000-8000-000000000000`).expect(404);
  });
});
