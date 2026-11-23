// The public invite preview (GET /v1/invitations/:id): what anyone with the link sees, what the
// invitee sees signed in, every status, unknown ids and the rate limit.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Json = Record<string, any>;

const WORKER = 'invite-preview-e2e';
const AVAILABLE = 'otterflo:agents:available';

describe('invite preview (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.redis.hdel(AVAILABLE, `opencode|${WORKER}`, `sandbox:docker|${WORKER}`);
    await t?.close();
  });
  beforeEach(async () => {
    // Every request here comes from 127.0.0.1: each test starts with a fresh budget.
    const keys = await t.redis.keys('otterflo:invite-preview:rate:*');
    if (keys.length) await t.redis.del(...keys);
  });

  const fresh = (label: string) => `${label}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.com`;
  const preview = (id: string, agent = t.browser()) => agent.get(`/v1/invitations/${id}`);
  /** Someone with this email, signed up and signed in. */
  const invitee = async (email: string, name = 'Kai Wong') => {
    const agent = t.browser();
    const res = await agent.post('/api/auth/sign-up/email').send({ name, email, password: PASSWORD }).expect(200);
    return { agent, userId: res.body.user.id as string, email };
  };
  const join = (workspaceId: string, person: Person, role = 'member') =>
    t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES ($1, $2, $3, clock_timestamp() + interval '1 second')`, [
      workspaceId,
      person.userId,
      role,
    ]);

  /** A workspace (Priya owns it) with a Design team, and an invitation to it from Priya. */
  async function invited(name: string, role = 'member') {
    const priya = await t.signUp('Priya Shah');
    const { id: workspaceId, slug } = await t.createWorkspace(priya.agent, name);
    const design = (await priya.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Design', color: 'magenta' }).expect(201)).body;
    const ops = (await priya.agent.post(`/v1/workspaces/${workspaceId}/teams`).send({ name: 'Ops', color: 'orange' }).expect(201)).body;
    const email = fresh('sam');
    const invitation = (await priya.agent.post(`/v1/workspaces/${workspaceId}/invitations`).send({ email, role, teamIds: [design.id] }).expect(201)).body;
    return { priya, workspaceId, slug, design, ops, email, invitation };
  }

  it('shows anyone with the link the workspace, the inviter, the role and a masked address, and nothing more', async () => {
    const { priya, workspaceId, slug, email, invitation } = await invited('Northwind Preview', 'admin');
    await t.db.query(`UPDATE users SET image = 'https://example.com/priya.png' WHERE id = $1`, [priya.userId]);

    const res = await preview(invitation.id).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      id: invitation.id,
      status: 'pending',
      expiresAt: invitation.expiresAt,
      role: 'admin',
      workspace: { id: workspaceId, name: 'Northwind Preview', slug },
      invitedBy: { name: 'Priya Shah', image: 'https://example.com/priya.png' },
      emailHint: `s•••@example.com`,
      forYou: false,
      alreadyMember: false,
    });
    expect(JSON.stringify(res.body)).not.toContain(email);
    expect(JSON.stringify(res.body)).not.toContain(priya.email);

    // Someone else, signed in, sees the same.
    const kai = await invitee(fresh('kai'));
    expect((await preview(invitation.id, kai.agent).expect(200)).body).toMatchObject({ forYou: false, alreadyMember: false });
    expect((await preview(invitation.id, kai.agent).expect(200)).body).not.toHaveProperty('teams');
    // A member of the workspace isn't the invitee either, but is already in.
    expect((await preview(invitation.id, priya.agent).expect(200)).body).toMatchObject({ forYou: false, alreadyMember: true });
    // An API key isn't a signed-in person.
    const key = (await priya.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Script' }).expect(201)).body.key as string;
    expect((await t.browser().get(`/v1/invitations/${invitation.id}`).set('authorization', `Bearer ${key}`).expect(200)).body).toMatchObject({
      forYou: false,
      alreadyMember: false,
    });
  });

  it('shows the invitee, signed in, the teams they join, the people and the agents', async () => {
    const { priya, workspaceId, design, email, invitation } = await invited('Northwind Teams');
    const others = await Promise.all(['Alex Kim', 'Lee Park', 'Dana Cruz', 'Rui Costa'].map((name) => t.signUp(name)));
    for (const person of others) await join(workspaceId, person);
    await t.db.query(`UPDATE users SET name = '' WHERE id = $1`, [others[0]!.userId]);
    // A worker can run OpenCode here; Claude Code is verified, but no worker has it.
    const until = String(Date.now() + 120_000);
    await t.redis.hset(AVAILABLE, `opencode|${WORKER}`, until, `sandbox:docker|${WORKER}`, until);

    const sam = await invitee(email.toUpperCase(), 'Sam Lee');
    const body = (await preview(invitation.id, sam.agent).expect(200)).body as Json;
    expect(body).toMatchObject({ status: 'pending', forYou: true, alreadyMember: false });
    // General first, then the invitation's own teams: not the teams it doesn't add them to.
    expect(body.teams).toEqual([
      { id: expect.any(String), name: 'General', color: 'saffron', icon: 'home', isGeneral: true },
      { id: design.id, name: 'Design', color: 'magenta', icon: 'design', isGeneral: false },
    ]);
    // Five people; four of them by how long they have been in, a nameless one by a masked address.
    expect(body.people.count).toBe(5);
    expect(body.people.sample).toEqual([
      { name: 'Priya Shah', image: null },
      { name: `${others[0]!.email[0]}•••@example.com`, image: null },
      { name: 'Lee Park', image: null },
      { name: 'Dana Cruz', image: null },
    ]);
    expect(JSON.stringify(body.people)).not.toContain(others[0]!.email);
    expect(body.agents).toEqual({
      count: 2,
      sample: [
        { id: 'otterflo', name: 'Otterflo', logo: null, kind: 'builtin', builtIn: true },
        { id: 'opencode', name: 'OpenCode', logo: 'opencode', kind: 'coding', builtIn: false },
      ],
    });

    // An agent the workspace turned off isn't counted; the built-in agent always is.
    await priya.agent.patch(`/v1/workspaces/${workspaceId}/agents/opencode`).send({ enabled: false }).expect(200);
    expect((await preview(invitation.id, sam.agent).expect(200)).body.agents).toEqual({
      count: 1,
      sample: [{ id: 'otterflo', name: 'Otterflo', logo: null, kind: 'builtin', builtIn: true }],
    });
    await t.redis.hdel(AVAILABLE, `opencode|${WORKER}`, `sandbox:docker|${WORKER}`);

    // Signed out again, the same link shows no more than to anyone.
    const out = (await preview(invitation.id).expect(200)).body;
    expect(out).toMatchObject({ forYou: false });
    for (const field of ['teams', 'people', 'agents']) expect(out).not.toHaveProperty(field);
  });

  it('says when an invitation expired, was canceled, accepted or declined, still naming the inviter', async () => {
    const statusOf = async (id: string, agent = t.browser()) => (await preview(id, agent).expect(200)).body as Json;

    const expired = await invited('Expired');
    await t.db.query(`UPDATE workspace_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1`, [expired.invitation.id]);
    const sam = await invitee(expired.email);
    const seen = await statusOf(expired.invitation.id, sam.agent);
    expect(seen).toMatchObject({ status: 'expired', forYou: true, invitedBy: { name: 'Priya Shah', image: null } });
    // Only a pending one shows the invitee more.
    for (const field of ['teams', 'people', 'agents']) expect(seen).not.toHaveProperty(field);

    const canceled = await invited('Canceled');
    await canceled.priya.agent.delete(`/v1/workspaces/${canceled.workspaceId}/invitations/${canceled.invitation.id}`).expect(204);
    expect(await statusOf(canceled.invitation.id)).toMatchObject({ status: 'canceled', invitedBy: { name: 'Priya Shah' } });

    const accepted = await invited('Accepted');
    const lee = await invitee(accepted.email, 'Lee Park');
    await lee.agent.post('/api/auth/organization/accept-invitation').send({ invitationId: accepted.invitation.id }).expect(200);
    expect(await statusOf(accepted.invitation.id, lee.agent)).toMatchObject({ status: 'accepted', forYou: true, alreadyMember: true });
    expect(await statusOf(accepted.invitation.id, lee.agent)).not.toHaveProperty('teams');

    const declined = await invited('Declined');
    const dana = await invitee(declined.email, 'Dana Cruz');
    await dana.agent.post('/api/auth/organization/reject-invitation').send({ invitationId: declined.invitation.id }).expect(200);
    expect(await statusOf(declined.invitation.id)).toMatchObject({ status: 'rejected', invitedBy: { name: 'Priya Shah' } });
  });

  it('answers 404 for an id no invitation has, and for anything that is not an id', async () => {
    for (const id of ['00000000-0000-4000-8000-000000000000', 'not-an-id', "1' OR '1'='1"]) {
      const res = await preview(encodeURIComponent(id)).expect(404);
      expect(res.body.error).toEqual({ code: 'not_found', message: 'Invitation not found.' });
    }
  });

  it('allows 30 previews a minute from one address, then answers 429 with Retry-After', async () => {
    const { invitation } = await invited('Rate limited');
    for (let i = 0; i < 30; i++) await preview(invitation.id).expect(200);
    const limited = await preview(invitation.id).expect(429);
    expect(limited.body.error).toEqual({ code: 'rate_limited', message: 'Too many invite previews from this address. Try again in a minute.' });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(limited.headers['retry-after'])).toBeLessThanOrEqual(60);
    // Unknown ids count too, so they can't be tried in bulk.
    await preview('00000000-0000-4000-8000-000000000000').expect(429);
  });
});
