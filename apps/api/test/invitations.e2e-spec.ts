import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Auth } from '../src/auth/lib/auth.options.js';
import { AUTH } from '../src/auth/lib/auth.tokens.js';
import { MailService } from '../src/mail/services/mail.service.js';
import { PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;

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
    const owner = await t.signUp('Alex Morgan');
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
      invitedBy: { userId: owner.userId, name: 'Alex Morgan' },
    });
    const days = (new Date(invited.body.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    const sent = mail.outbox.find((m) => m.to === email);
    expect(sent?.subject).toBe('Alex Morgan invited you to Invited on Otterflo');
    expect(sent?.text).toContain(`${WEB_ORIGIN}/invite/${invited.body.id}`);

    const pending = await owner.agent.get(`/v1/workspaces/${workspaceId}/invitations`).expect(200);
    expect(pending.body.map((i: { id: string }) => i.id)).toEqual([invited.body.id]);

    // The invitee signs up and accepts with the Better Auth client endpoint.
    const sam = t.browser();
    await sam.post('/api/auth/sign-up/email').send({ name: 'Sam Carter', email, password: 'another-horse-battery' }).expect(200);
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
    const owner = await t.signUp('Alex Morgan');
    const { id: workspaceId } = await t.createWorkspace(owner.agent, 'Canceled');
    const invited = (await owner.agent.post(`/v1/workspaces/${workspaceId}/invitations`).send({ email: 'jordan@example.com', role: 'admin' }).expect(201)).body;
    expect(invited.teamIds).toEqual([]);

    const member = await t.signUp('Sam Carter');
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

  /** A workspace with an owner (Alex), an admin (Jordan) and a member (Sam). */
  async function workspace(name: string) {
    const alex = await t.signUp('Alex Morgan');
    const jordan = await t.signUp('Jordan Bailey');
    const sam = await t.signUp('Sam Carter');
    const { id } = await t.createWorkspace(alex.agent, name);
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin'), ($1, $3, 'member')`, [id, jordan.userId, sam.userId]);
    return { id, alex, jordan, sam };
  }
  const invite = async (by: Person, workspaceId: string, email: string, role = 'member') =>
    (await by.agent.post(`/v1/workspaces/${workspaceId}/invitations`).send({ email, role }).expect(201)).body as { id: string; role: string };
  const statusOf = async (invitationId: string) =>
    (await t.db.query(`SELECT status FROM workspace_invitations WHERE id = $1`, [invitationId])).rows[0]?.status as string | undefined;
  const roleIn = async (workspaceId: string, userId: string) =>
    (await t.db.query(`SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, userId])).rows[0]?.role as string | undefined;
  /** Someone with this email, signed up and signed in. */
  const invitee = async (email: string, name = 'Jamie Shaw') => {
    const agent = t.browser();
    const res = await agent.post('/api/auth/sign-up/email').send({ name, email, password: PASSWORD }).expect(200);
    return { agent, userId: res.body.user.id as string, email };
  };
  const accept = (person: { agent: Person['agent'] }, invitationId: string) => person.agent.post('/api/auth/organization/accept-invitation').send({ invitationId });
  const reject = (person: { agent: Person['agent'] }, invitationId: string) => person.agent.post('/api/auth/organization/reject-invitation').send({ invitationId });
  const fresh = (label: string) => `${label}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.com`;

  it('never invites an owner: Better Auth refuses a role list, and its invitation routes are closed to browsers', async () => {
    const { id, jordan, sam } = await workspace('No owners');
    // The product API takes admin or member only.
    for (const role of ['owner', 'member, owner', 'admin,owner']) {
      await jordan.agent.post(`/v1/workspaces/${id}/invitations`).send({ email: fresh('x'), role }).expect(400);
    }
    // Better Auth's own route, as an admin's browser would call it: closed.
    const closed = await jordan.agent.post('/api/auth/organization/invite-member').send({ email: fresh('x'), role: 'member, owner', organizationId: id }).expect(404);
    expect(closed.body.message).toMatch(/POST \/v1\/workspaces\/\{id\}\/invitations/);
    // And server-side, with the admin's session: the role hook refuses it.
    const signedIn = await request(t.url).post('/api/auth/sign-in/email').set('Origin', WEB_ORIGIN).send({ email: jordan.email, password: PASSWORD }).expect(200);
    const cookie = (signedIn.headers['set-cookie'] as unknown as string[]).map((value) => value.split(';')[0]).join('; ');
    const auth = t.app.get<Auth>(AUTH);
    const create = (role: string) =>
      auth.api.createInvitation({ headers: new Headers({ cookie }), body: { email: fresh('x'), role: role as 'member', organizationId: id } });
    // Better Auth finds the owner in "member, owner" itself (it trims each role since 1.7.19).
    await expect(create('member, owner')).rejects.toMatchObject({ statusCode: 403 });
    await expect(create('owner')).rejects.toMatchObject({ statusCode: 403 });
    // A list without the owner gets past Better Auth; the role hook stops it.
    await expect(create('admin, member')).rejects.toMatchObject({ statusCode: 400, body: { message: 'Invite people as admin or member.' } });
    expect((await t.db.query(`SELECT role FROM workspace_invitations WHERE workspace_id = $1`, [id])).rows).toEqual([]);

    // Members could read invitations and the whole workspace through Better Auth: closed too.
    await invite(jordan, id, fresh('pending'));
    await sam.agent.get(`/api/auth/organization/list-invitations?organizationId=${id}`).expect(404);
    await sam.agent.get(`/api/auth/organization/get-full-organization?organizationId=${id}`).expect(404);
    await sam.agent.post('/api/auth/organization/update').send({ organizationId: id, data: { name: 'Renamed' } }).expect(404);
    await sam.agent.post('/api/auth/api-key/create').send({ name: 'Sneaky' }).expect(404);
    // The routes the web app uses still work.
    await sam.agent.get('/api/auth/get-session').expect(200);
    await sam.agent.post('/api/auth/organization/set-active').send({ organizationId: id }).expect(200);
  });

  it("answers 403 to someone accepting or reading another person's invitation", async () => {
    const { id, alex } = await workspace('Not yours');
    const invited = await invite(alex, id, fresh('sam'));
    const jamie = await invitee(fresh('jamie'));
    const refused = await accept(jamie, invited.id).expect(403);
    expect(refused.body.code).toBe('YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION');
    await jamie.agent.get(`/api/auth/organization/get-invitation?id=${invited.id}`).expect(403);
    await reject(jamie, invited.id).expect(403);
    expect(await statusOf(invited.id)).toBe('pending');
    expect(await roleIn(id, jamie.userId)).toBeUndefined();
  });

  describe.each(['member', 'admin'])('an invitation as %s', (role) => {
    it('is accepted with that role, once', async () => {
      const { id, alex } = await workspace(`Accept ${role}`);
      const email = fresh(role);
      const invited = await invite(alex, id, email, role);
      const person = await invitee(email);
      await accept(person, invited.id).expect(200);
      expect(await roleIn(id, person.userId)).toBe(role);
      expect(await statusOf(invited.id)).toBe('accepted');
      await accept(person, invited.id).expect(400);
      // Too late to cancel it.
      const late = await alex.agent.delete(`/v1/workspaces/${id}/invitations/${invited.id}`).expect(409);
      expect(late.body.error).toEqual({ code: 'conflict', message: 'This invitation was already accepted.' });
      expect(await statusOf(invited.id)).toBe('accepted');
    });

    it('is declined, and then neither accepted nor canceled', async () => {
      const { id, alex } = await workspace(`Decline ${role}`);
      const email = fresh(role);
      const invited = await invite(alex, id, email, role);
      const person = await invitee(email);
      await reject(person, invited.id).expect(200);
      expect(await statusOf(invited.id)).toBe('rejected');
      await accept(person, invited.id).expect(400);
      expect(await roleIn(id, person.userId)).toBeUndefined();
      expect((await alex.agent.get(`/v1/workspaces/${id}/invitations`).expect(200)).body).toEqual([]);
      const late = await alex.agent.delete(`/v1/workspaces/${id}/invitations/${invited.id}`).expect(409);
      expect(late.body.error.message).toBe('This invitation was already declined.');
    });

    it('is canceled, and its link stops working', async () => {
      const { id, alex, jordan } = await workspace(`Cancel ${role}`);
      const email = fresh(role);
      const invited = await invite(alex, id, email, role);
      const person = await invitee(email);
      await jordan.agent.delete(`/v1/workspaces/${id}/invitations/${invited.id}`).expect(204);
      expect(await statusOf(invited.id)).toBe('canceled');
      await person.agent.get(`/api/auth/organization/get-invitation?id=${invited.id}`).expect(400);
      await accept(person, invited.id).expect(400);
      expect(await roleIn(id, person.userId)).toBeUndefined();
      // Canceling it again changes nothing.
      await alex.agent.delete(`/v1/workspaces/${id}/invitations/${invited.id}`).expect(204);
    });

    it('expires after its time, and can no longer be accepted', async () => {
      const { id, alex } = await workspace(`Expire ${role}`);
      const email = fresh(role);
      const invited = await invite(alex, id, email, role);
      await t.db.query(`UPDATE workspace_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1`, [invited.id]);
      const person = await invitee(email);
      await person.agent.get(`/api/auth/organization/get-invitation?id=${invited.id}`).expect(400);
      await accept(person, invited.id).expect(400);
      expect(await roleIn(id, person.userId)).toBeUndefined();
      expect((await alex.agent.get(`/v1/workspaces/${id}/invitations`).expect(200)).body).toEqual([]);
    });

    it('is replaced by inviting the same address again, with the new role', async () => {
      const { id, alex } = await workspace(`Reinvite ${role}`);
      const email = fresh(role);
      const first = await invite(alex, id, email, role);
      const other = role === 'admin' ? 'member' : 'admin';
      const second = await invite(alex, id, email, other);
      expect(await statusOf(first.id)).toBe('canceled');
      expect((await alex.agent.get(`/v1/workspaces/${id}/invitations`).expect(200)).body.map((item: { id: string }) => item.id)).toEqual([second.id]);
      const person = await invitee(email);
      await accept(person, first.id).expect(400);
      await accept(person, second.id).expect(200);
      expect(await roleIn(id, person.userId)).toBe(other);
    });
  });

  it('settles a cancel and an accept that come at once: one wins, and the other says so', async () => {
    const { id, alex } = await workspace('Race');
    for (let round = 0; round < 5; round++) {
      const email = fresh(`race${round}`);
      const invited = await invite(alex, id, email);
      const person = await invitee(email);
      const [accepted, canceled] = await Promise.all([accept(person, invited.id), alex.agent.delete(`/v1/workspaces/${id}/invitations/${invited.id}`)]);
      const status = await statusOf(invited.id);
      if (canceled.status === 204) {
        expect(accepted.status).toBe(400);
        expect(status).toBe('canceled');
        expect(await roleIn(id, person.userId)).toBeUndefined();
      } else {
        expect(canceled.status).toBe(409);
        expect(accepted.status).toBe(200);
        expect(status).toBe('accepted');
        expect(await roleIn(id, person.userId)).toBe('member');
      }
    }
  });
});
