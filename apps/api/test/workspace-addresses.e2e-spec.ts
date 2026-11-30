// Workspace addresses: slugs and their history, checking and resolving them, asking to join, and
// one workspace per request (contracts/product-api.md, "Workspace addresses", "Asking to join",
// "One workspace per request").
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MailService } from '../src/mail/services/mail.service.js';
import { MemberActivityService } from '../src/members/services/member-activity.service.js';
import { WorkspacesService } from '../src/workspaces/services/workspaces.service.js';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { WEB_ORIGIN } from './setup/test-env.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Mail = { to: string; subject: string; text: string; html: string };

describe('workspace addresses (e2e)', () => {
  let t: TestApp;
  let outbox: Mail[];

  beforeAll(async () => {
    t = await startTestApp();
    outbox = t.app.get(MailService).outbox;
  });
  afterAll(async () => {
    await t?.close();
  });

  /** A slug no other suite uses. */
  const fresh = (base: string) => `${base}-${randomUUID().slice(0, 8)}`;

  const join = (workspaceId: string, person: Person, role = 'member') =>
    t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES ($1, $2, $3, clock_timestamp() + interval '1 second')`, [
      workspaceId,
      person.userId,
      role,
    ]);

  const setSlug = (person: Person, workspaceId: string, slug: string) => person.agent.patch(`/v1/workspaces/${workspaceId}`).send({ slug });
  const resolve = (person: Person, slug: string) => person.agent.get(`/v1/workspace-addresses/${slug}`);
  const check = (person: Person, query: Record<string, string>) => person.agent.get('/v1/workspace-addresses/check').query(query);
  const ask = (person: Person, slug: string) => person.agent.post(`/v1/workspace-addresses/${slug}/join-requests`);
  const inbox = (person: Person, workspaceId: string, query: Record<string, string> = {}) =>
    person.agent.get(`/v1/workspaces/${workspaceId}/inbox/join-requests`).query(query);
  const answer = (person: Person, workspaceId: string, requestId: string, verb: 'approve' | 'deny') =>
    person.agent.post(`/v1/workspaces/${workspaceId}/join-requests/${requestId}/${verb}`);
  const apiKey = async (person: Person, workspaceId: string) =>
    (await person.agent.post(`/v1/workspaces/${workspaceId}/api-keys`).send({ name: 'Laptop' }).expect(201)).body.key as string;
  /** Lets a person make more checks and resolves at once, as a minute passing would. */
  const resetBudget = (person: Person) => t.redis.del(`otterflo:workspace-addresses:rate:${person.userId.toLowerCase()}`);

  /** Acme, with an owner (Alex), an admin (Jordan) and a member (Drew), at an address of its own. */
  async function acme() {
    const alex = await t.signUp('Alex Morgan');
    const jordan = await t.signUp('Jordan Bailey');
    const drew = await t.signUp('Drew Foster');
    const { id } = await t.createWorkspace(alex.agent, 'Acme Software');
    await join(id, jordan, 'admin');
    await join(id, drew);
    const slug = fresh('acme');
    await setSlug(alex, id, slug).expect(200);
    return { id, slug, alex, jordan, drew };
  }

  describe('slugs and their history', () => {
    it('keeps old slugs: they resolve to the current one, nobody else can take them, and the owner can take one back', async () => {
      const alex = await t.signUp('Alex Morgan');
      const ws = await t.createWorkspace(alex.agent, 'Acme Software');
      const first = fresh('acme');
      const second = fresh('acme-hq');
      await setSlug(alex, ws.id, first).expect(200);
      expect((await setSlug(alex, ws.id, second).expect(200)).body).toMatchObject({ id: ws.id, slug: second });

      // The old slug opens the workspace under its current one.
      const old = (await resolve(alex, first).expect(200)).body;
      expect(old).toEqual({
        slug: first,
        currentSlug: second,
        member: true,
        workspace: { id: ws.id, name: 'Acme Software', slug: second, role: 'owner', plan: null, logo: null, color: null, lastActiveAt: expect.any(String), suspended: null },
        joinRequest: null,
      });
      const { rows } = await t.db.query(`SELECT slug FROM workspace_slugs WHERE workspace_id = $1 ORDER BY created_at, slug`, [ws.id]);
      expect(rows.map((row: { slug: string }) => row.slug).sort()).toEqual([ws.slug, first, second].sort());

      // Nobody else can take it: not by PATCH, not by POST /v1/workspaces, not in onboarding.
      const sam = await t.signUp('Sam Taylor');
      const harbor = await t.createWorkspace(sam.agent, 'Harbor');
      for (const slug of [first, second, ws.slug]) {
        expect((await setSlug(sam, harbor.id, slug).expect(409)).body.error).toMatchObject({ code: 'conflict', message: `The address "${slug}" is taken.` });
        expect((await sam.agent.post('/v1/workspaces').send({ name: 'Harbor two', slug }).expect(409)).body.error.code).toBe('conflict');
      }
      const reese = await t.signUp('Reese Bell');
      expect((await reese.agent.post('/v1/onboarding/company').send({ name: 'Tidewater', slug: first }).expect(409)).body.error.code).toBe('conflict');
      expect((await reese.agent.get('/v1/me').expect(200)).body.workspaces).toEqual([]);
      // Nor by any other path: the database refuses it.
      await expect(t.db.query(`UPDATE workspaces SET slug = $1 WHERE id = $2`, [first, harbor.id])).rejects.toMatchObject({ code: '23505' });
      await expect(
        t.db.query(`INSERT INTO workspaces (id, name, slug, created_at) VALUES ($1, 'Sneaky', $2, now())`, [randomUUID(), second]),
      ).rejects.toMatchObject({ code: '23505' });

      // The workspace takes an old slug of its own back; the other one stays its own.
      await setSlug(alex, ws.id, first).expect(200);
      expect((await resolve(alex, second).expect(200)).body).toMatchObject({ slug: second, currentSlug: first, member: true });
      await setSlug(sam, harbor.id, second).expect(409);

      // Onboarding takes a free slug of its own choosing.
      const own = fresh('tidewater');
      const made = (await reese.agent.post('/v1/onboarding/company').send({ name: 'Tidewater', slug: own }).expect(201)).body.workspaceId as string;
      expect((await reese.agent.get(`/v1/workspaces/${made}`).expect(200)).body.slug).toBe(own);
      await reese.agent.post('/v1/onboarding/company').send({ name: 'Tidewater', slug: 'Not A Slug' }).expect(400);
      expect((await reese.agent.post('/v1/onboarding/company').send({ name: 'Tidewater', slug: 'help' }).expect(400)).body.error.message).toMatch(/reserved/);
    });

    it('answers 409 when only the database catches a taken slug (two requests at once)', async () => {
      const alex = await t.signUp('Alex Morgan');
      const ws = await t.createWorkspace(alex.agent, 'Acme Software');
      const old = fresh('acme');
      await setSlug(alex, ws.id, old).expect(200);
      await setSlug(alex, ws.id, fresh('acme-hq')).expect(200);
      const sam = await t.signUp('Sam Taylor');
      const harbor = await t.createWorkspace(sam.agent, 'Harbor');
      // As if another request took the slug between the API's check and the write.
      const workspaces = t.app.get(WorkspacesService);
      const holder = workspaces.slugHolder;
      workspaces.slugHolder = async () => null;
      try {
        expect((await setSlug(sam, harbor.id, old).expect(409)).body.error).toEqual({ code: 'conflict', message: `The address "${old}" is taken.` });
        // Through Better Auth's createOrganization too.
        expect((await sam.agent.post('/v1/workspaces').send({ name: 'Harbor two', slug: old }).expect(409)).body.error.code).toBe('conflict');
      } finally {
        workspaces.slugHolder = holder;
      }
      expect((await resolve(sam, old).expect(200)).body).toMatchObject({ currentSlug: expect.not.stringMatching(old), member: false });
    });

    it('refuses reserved slugs, and skips taken and reserved ones when making a slug from a name', async () => {
      const alex = await t.signUp('Alex Morgan');
      const ws = await t.createWorkspace(alex.agent, 'Acme Software');
      for (const slug of ['settings', 'admin', 'w', 'check']) {
        const refused = (await setSlug(alex, ws.id, slug).expect(400)).body.error;
        expect(refused).toMatchObject({ code: 'invalid', message: expect.stringMatching(/^That address is reserved/) });
      }
      expect((await alex.agent.post('/v1/workspaces').send({ name: 'Admin', slug: 'admin' }).expect(400)).body.error.code).toBe('invalid');
      await setSlug(alex, ws.id, 'Acme').expect(400);

      // A name whose slug is reserved, or another workspace had, gets a suffix.
      expect((await alex.agent.post('/v1/workspaces').send({ name: 'Admin' }).expect(201)).body.slug).toMatch(/^admin-[0-9a-f]{4}$/);
      const taken = fresh('harbor');
      const sam = await t.signUp('Sam Taylor');
      const harbor = await t.createWorkspace(sam.agent, 'Harbor');
      await setSlug(sam, harbor.id, taken).expect(200);
      await setSlug(sam, harbor.id, fresh('harbor')).expect(200);
      const named = (await alex.agent.post('/v1/workspaces').send({ name: taken }).expect(201)).body.slug as string;
      expect(named).toMatch(new RegExp(`^${taken}-[0-9a-f]{4}$`));

      // A workspace that had a reserved slug before the rules keeps it.
      const legacy = await t.createWorkspace(alex.agent, 'Legacy');
      await t.db.query(`UPDATE workspaces SET slug = 'support' WHERE id = $1`, [legacy.id]);
      await alex.agent.patch(`/v1/workspaces/${legacy.id}`).send({ name: 'Legacy desk', slug: 'support' }).expect(200);
      expect((await check(alex, { slug: 'support', workspaceId: legacy.id }).expect(200)).body).toEqual({ slug: 'support', available: true, reason: null });
      expect((await check(alex, { slug: 'support' }).expect(200)).body.reason).toBe('reserved');
      expect((await resolve(alex, 'support').expect(200)).body).toMatchObject({ currentSlug: 'support', member: true });
    });
  });

  describe('checking and resolving', () => {
    it('checks a slug as someone types it', async () => {
      const { id, slug, alex } = await acme();
      const sam = await t.signUp('Sam Taylor');
      const harbor = await t.createWorkspace(sam.agent, 'Harbor');
      const later = fresh('acme-hq');
      await setSlug(alex, id, later).expect(200);

      const free = fresh('tidewater');
      expect((await check(sam, { slug: free }).expect(200)).body).toEqual({ slug: free, available: true, reason: null });
      expect((await check(sam, { slug: `  ${free} ` }).expect(200)).body).toEqual({ slug: free, available: true, reason: null });
      for (const bad of ['Acme', 'acme co', '-acme', 'x'.repeat(49)]) {
        expect((await check(sam, { slug: bad }).expect(200)).body, bad).toMatchObject({ available: false, reason: 'invalid' });
      }
      expect((await check(sam, { slug: '' }).expect(200)).body).toMatchObject({ available: false, reason: 'invalid' });
      expect((await check(sam, { slug: 'admin' }).expect(200)).body).toEqual({ slug: 'admin', available: false, reason: 'reserved' });
      expect((await check(sam, { slug: 'check' }).expect(200)).body.reason).toBe('reserved');
      // Taken now, or before.
      expect((await check(sam, { slug: later }).expect(200)).body).toEqual({ slug: later, available: false, reason: 'taken' });
      expect((await check(sam, { slug }).expect(200)).body).toEqual({ slug, available: false, reason: 'taken' });
      // A workspace's own slugs, now or before, are its to take.
      expect((await check(alex, { slug, workspaceId: id }).expect(200)).body).toEqual({ slug, available: true, reason: null });
      expect((await check(alex, { slug: later, workspaceId: id }).expect(200)).body.available).toBe(true);
      expect((await check(alex, { slug: harbor.slug, workspaceId: id }).expect(200)).body.reason).toBe('taken');
      // Only for a workspace the caller is in.
      expect((await check(alex, { slug, workspaceId: harbor.id }).expect(404)).body.error.code).toBe('not_found');
      await check(alex, { slug, workspaceId: 'not-a-workspace' }).expect(404);
      await alex.agent.get('/v1/workspace-addresses/check').expect(400);
      // Signed-in people only.
      const key = await apiKey(alex, id);
      await t.browser().get('/v1/workspace-addresses/check').query({ slug }).set('authorization', `Bearer ${key}`).expect(403);
    });

    it('resolves an address: members see the workspace, anyone else only that it exists', async () => {
      const { id, slug, alex } = await acme();
      await t.db.query(`INSERT INTO workspace_branding (workspace_id, colors) VALUES ($1, '["#4a12e0"]'::jsonb) ON CONFLICT (workspace_id) DO UPDATE SET colors = EXCLUDED.colors`, [id]);
      expect((await resolve(alex, slug).expect(200)).body).toEqual({
        slug,
        currentSlug: slug,
        member: true,
        workspace: { id, name: 'Acme Software', slug, role: 'owner', plan: null, logo: null, color: '#4A12E0', lastActiveAt: expect.any(String), suspended: null },
        joinRequest: null,
      });

      const sam = await t.signUp('Sam Taylor');
      const outside = await resolve(sam, slug).expect(200);
      expect(outside.body).toEqual({ slug, currentSlug: slug, member: false, workspace: null, joinRequest: null });
      // Nothing about the workspace but its address.
      expect(outside.text).not.toContain(id);
      expect(outside.text).not.toContain('Acme Software');
      expect(outside.text).not.toContain('4A12E0');
      // The address opens nothing.
      await sam.agent.get(`/v1/workspaces/${id}`).expect(404);
      await sam.agent.get(`/v1/workspaces/${id}/members`).expect(404);

      expect((await resolve(sam, fresh('nowhere')).expect(404)).body.error.code).toBe('not_found');
      await resolve(sam, 'Not-A-Slug').expect(404);
      await resolve(sam, 'a'.repeat(60)).expect(404);
      const key = await apiKey(alex, id);
      await t.browser().get(`/v1/workspace-addresses/${slug}`).set('authorization', `Bearer ${key}`).expect(403);
    });

    it('lets one person make 60 checks and resolves together a minute', async () => {
      const { slug } = await acme();
      const sam = await t.signUp('Sam Taylor');
      for (let i = 0; i < 30; i++) {
        await resolve(sam, slug).expect(200);
        await check(sam, { slug: `probe-${i}` }).expect(200);
      }
      const limited = await resolve(sam, slug).expect(429);
      expect(limited.body.error.code).toBe('rate_limited');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(Number(limited.headers['retry-after'])).toBeLessThanOrEqual(60);
      expect((await check(sam, { slug }).expect(429)).headers['retry-after']).toBeDefined();
      // Their own budget: someone else goes on.
      const reese = await t.signUp('Reese Bell');
      await resolve(reese, slug).expect(200);
      await resetBudget(sam);
      await resolve(sam, slug).expect(200);
    });
  });

  describe('asking to join', () => {
    const mailTo = (email: string) => outbox.filter((message) => message.to === email);

    it('asks once, tells the owners and admins, and approving lets the person in', async () => {
      const { id, slug, alex, jordan, drew } = await acme();
      const current = fresh('acme-hq');
      await setSlug(alex, id, current).expect(200);
      const sam = await t.signUp('Sam Taylor');

      // By an old address too. Asking again answers the same request.
      const asked = await ask(sam, slug).expect(201);
      expect(asked.body).toEqual({ id: expect.any(String), status: 'pending', createdAt: expect.any(String), expiresAt: expect.any(String), answeredAt: null });
      const days = (new Date(asked.body.expiresAt).getTime() - new Date(asked.body.createdAt).getTime()) / 86_400_000;
      expect(days).toBeCloseTo(30, 3);
      expect((await ask(sam, current).expect(200)).body).toEqual(asked.body);
      expect((await resolve(sam, current).expect(200)).body).toMatchObject({ member: false, workspace: null, joinRequest: asked.body });

      // Each owner and admin gets an email with the Inbox's address; members don't.
      const inboxLink = `${WEB_ORIGIN}/w/${current}/inbox`;
      for (const person of [alex, jordan]) {
        const mail = await eventually(async () => mailTo(person.email).find((message) => message.text.includes(inboxLink)));
        expect(mail.subject).toBe('Sam Taylor asked to join Acme Software on Otterflo');
        expect(mail.text).toContain(sam.email);
      }
      expect(mailTo(drew.email)).toEqual([]);
      expect(outbox.filter((message) => message.text.includes(inboxLink))).toHaveLength(2);

      // Owners and admins see it in their Inbox; members don't; outsiders get 404.
      const item = {
        kind: 'join_request',
        request: {
          id: asked.body.id,
          status: 'pending',
          person: { userId: sam.userId, name: 'Sam Taylor', email: sam.email, image: null, emailVerified: false },
          createdAt: asked.body.createdAt,
          expiresAt: asked.body.expiresAt,
          answeredAt: null,
          answeredBy: null,
        },
        handledAt: null,
      };
      expect((await inbox(alex, id).expect(200)).body).toEqual([item]);
      expect((await inbox(jordan, id, { status: 'open' }).expect(200)).body).toEqual([item]);
      expect((await inbox(jordan, id, { status: 'handled' }).expect(200)).body).toEqual([]);
      expect((await inbox(drew, id).expect(200)).body).toEqual([]);
      await inbox(sam, id).expect(404);
      await inbox(alex, id, { limit: '0' }).expect(400);

      // Only owners and admins answer, signed in, and only this workspace's requests.
      expect((await answer(drew, id, asked.body.id, 'approve').expect(403)).body.error.code).toBe('forbidden');
      await answer(sam, id, asked.body.id, 'approve').expect(404);
      const key = await apiKey(alex, id);
      await t.browser().post(`/v1/workspaces/${id}/join-requests/${asked.body.id}/approve`).set('authorization', `Bearer ${key}`).expect(403);
      const harbor = await t.createWorkspace(alex.agent, 'Harbor');
      await answer(alex, harbor.id, asked.body.id, 'approve').expect(404);
      await answer(alex, id, 'not-a-request', 'approve').expect(404);
      await answer(alex, id, randomUUID(), 'deny').expect(404);

      const approved = (await answer(alex, id, asked.body.id, 'approve').expect(200)).body;
      expect(approved).toEqual({
        ...item,
        request: { ...item.request, status: 'approved', answeredAt: expect.any(String), answeredBy: { userId: alex.userId, name: 'Alex Morgan' } },
        handledAt: approved.request.answeredAt,
      });
      expect((await answer(jordan, id, asked.body.id, 'deny').expect(409)).body.error).toMatchObject({ code: 'conflict', details: { status: 'approved' } });
      await answer(alex, id, asked.body.id, 'approve').expect(409);

      // Sam is a member now, in General only, and can open the workspace.
      expect((await sam.agent.get(`/v1/workspaces/${id}`).expect(200)).body).toMatchObject({ id, role: 'member', slug: current });
      const members = (await alex.agent.get(`/v1/workspaces/${id}/members`).expect(200)).body as Array<{ userId: string; role: string; teamIds: string[] }>;
      expect(members.find((member) => member.userId === sam.userId)).toMatchObject({ role: 'member', teamIds: [] });
      expect((await resolve(sam, slug).expect(200)).body).toMatchObject({ currentSlug: current, member: true, workspace: { id, role: 'member' }, joinRequest: null });
      const welcome = await eventually(async () => mailTo(sam.email).find((message) => message.subject === "You're in Acme Software on Otterflo"));
      expect(welcome.text).toContain(`${WEB_ORIGIN}/w/${current}`);
      expect(welcome.text).not.toContain(`${WEB_ORIGIN}/w/${current}/`);

      // Who answered sees it as handled; the other admin no longer sees it.
      expect((await inbox(alex, id, { status: 'handled' }).expect(200)).body).toEqual([approved]);
      expect((await inbox(alex, id, { status: 'open' }).expect(200)).body).toEqual([]);
      expect((await inbox(alex, id, { since: new Date(Date.now() + 60_000).toISOString() }).expect(200)).body).toEqual([]);
      expect((await inbox(jordan, id).expect(200)).body).toEqual([]);

      // A member can't ask.
      expect((await ask(sam, current).expect(409)).body.error).toMatchObject({ code: 'conflict', message: 'You are in this workspace already.' });
      await ask(alex, current).expect(409);
    });

    it('lets people ask again 7 days after a denial, and treats unanswered requests as expired after 30 days', async () => {
      const { id, slug, alex } = await acme();
      const jamie = await t.signUp('Jamie Fox');
      const asked = (await ask(jamie, slug).expect(201)).body;
      const denied = (await answer(alex, id, asked.id, 'deny').expect(200)).body;
      expect(denied.request).toMatchObject({ id: asked.id, status: 'denied', answeredBy: { userId: alex.userId, name: 'Alex Morgan' } });
      expect(mailTo(jamie.email).filter((message) => message.subject.startsWith("You're in"))).toEqual([]);
      expect((await resolve(jamie, slug).expect(200)).body.joinRequest).toMatchObject({ id: asked.id, status: 'denied', answeredAt: expect.any(String) });

      const again = await ask(jamie, slug).expect(409);
      expect(again.body.error.code).toBe('conflict');
      expect(again.body.error.message).toMatch(/denied on .* You can ask again from /);
      // A week later they may.
      await t.db.query(`UPDATE workspace_join_requests SET answered_at = now() - interval '8 days' WHERE id = $1`, [asked.id]);
      const second = (await ask(jamie, slug).expect(201)).body;
      expect(second.id).not.toBe(asked.id);

      // Unanswered for 30 days: expired, out of the Inbox, and answering it is too late.
      await t.db.query(`UPDATE workspace_join_requests SET expires_at = now() - interval '1 second' WHERE id = $1`, [second.id]);
      expect((await resolve(jamie, slug).expect(200)).body.joinRequest).toMatchObject({ id: second.id, status: 'expired' });
      const items = (await inbox(alex, id).expect(200)).body as Array<{ request: { id: string; status: string } }>;
      expect(items.map((item) => [item.request.id, item.request.status])).toEqual([[asked.id, 'denied']]);
      expect((await answer(alex, id, second.id, 'approve').expect(409)).body.error).toMatchObject({ code: 'conflict', details: { status: 'expired' } });
      const third = (await ask(jamie, slug).expect(201)).body;
      expect(third.id).not.toBe(second.id);
      const { rows } = await t.db.query(`SELECT status FROM workspace_join_requests WHERE id = $1`, [second.id]);
      expect(rows[0].status).toBe('expired');
    });

    it('lifts a removal’s domain join block, and leaves someone who joined meanwhile as they are', async () => {
      const { id, slug, alex, drew } = await acme();
      // Removed by an owner: blocked from domain join until let in again.
      await alex.agent.delete(`/v1/workspaces/${id}/members/${drew.userId}`).expect(204);
      const blocked = () => t.db.query(`SELECT 1 FROM workspace_join_blocks WHERE workspace_id = $1 AND user_id = $2`, [id, drew.userId]);
      expect((await blocked()).rows).toHaveLength(1);
      const asked = (await ask(drew, slug).expect(201)).body;
      await answer(alex, id, asked.id, 'approve').expect(200);
      expect((await blocked()).rows).toHaveLength(0);
      expect((await drew.agent.get(`/v1/workspaces/${id}`).expect(200)).body.role).toBe('member');

      // Asked, then invited as an admin before anyone answered: approving keeps them an admin.
      const sawyer = await t.signUp('Sawyer Lowe');
      const pending = (await ask(sawyer, slug).expect(201)).body;
      await join(id, sawyer, 'admin');
      const approved = (await answer(alex, id, pending.id, 'approve').expect(200)).body;
      expect(approved.request.status).toBe('approved');
      expect((await sawyer.agent.get(`/v1/workspaces/${id}`).expect(200)).body.role).toBe('admin');
    });

    it('limits new requests to 10 a day per person, and refuses API keys and unknown addresses', async () => {
      const { id, slug, alex } = await acme();
      const sam = await t.signUp('Sam Taylor');
      const harbor = await t.createWorkspace(sam.agent, 'Harbor');
      const harper = await t.signUp('Harper Burke');
      // Ten requests today, elsewhere (answered or expired, they still count).
      await t.db.query(
        `INSERT INTO workspace_join_requests (workspace_id, user_id, status, created_at, expires_at)
         SELECT $1, $2, 'expired', now() - (n * interval '1 minute'), now() FROM generate_series(1, 10) AS n`,
        [harbor.id, harper.userId],
      );
      const limited = await ask(harper, slug).expect(429);
      expect(limited.body.error).toMatchObject({ code: 'rate_limited', message: expect.stringMatching(/10 times today/) });
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(23 * 60 * 60);
      await t.db.query(`UPDATE workspace_join_requests SET created_at = now() - interval '25 hours' WHERE user_id = $1`, [harper.userId]);
      await ask(harper, slug).expect(201);

      expect((await ask(sam, fresh('nowhere')).expect(404)).body.error.code).toBe('not_found');
      await ask(sam, 'Not-A-Slug').expect(404);
      const key = await apiKey(alex, id);
      await t.browser().post(`/v1/workspace-addresses/${harbor.slug}/join-requests`).set('authorization', `Bearer ${key}`).expect(403);
    });
  });

  describe('one workspace per request', () => {
    /** A workspace with its first task in General, GEN-1, which every member sees. */
    async function withTask(owner: Person, name: string, title: string) {
      const ws = await t.createWorkspace(owner.agent, name);
      const general = (await owner.agent.get(`/v1/workspaces/${ws.id}/teams`).expect(200)).body[0];
      expect(general).toMatchObject({ name: 'General', key: 'GEN' });
      const task = (await owner.agent.post(`/v1/workspaces/${ws.id}/tasks`).send({ teamId: general.id, title }).expect(201)).body;
      expect(task.id).toBe('GEN-1');
      return ws;
    }

    it("acts in the workspace each request names, never the session's active one", async () => {
      const alex = await t.signUp('Alex Morgan');
      const a = await withTask(alex, 'Acme', 'Draft launch emails');
      const b = await withTask(alex, 'Harbor', 'Plan the harbor tour');
      await alex.agent.post('/api/auth/organization/set-active').send({ organizationId: a.id }).expect(200);
      expect((await alex.agent.get('/v1/me').expect(200)).body.activeWorkspaceId).toBe(a.id);

      // The query names the workspace, whatever the session's active one.
      expect((await alex.agent.get(`/v1/tasks/GEN-1?workspaceId=${b.id}`).expect(200)).body.title).toBe('Plan the harbor tour');
      expect((await alex.agent.get(`/v1/tasks/GEN-1?workspaceId=${a.id}`).expect(200)).body.title).toBe('Draft launch emails');
      await alex.agent.patch(`/v1/tasks/GEN-1?workspaceId=${b.id}`).send({ priority: 'high' }).expect(200);
      expect((await alex.agent.get(`/v1/tasks/GEN-1?workspaceId=${a.id}`).expect(200)).body.priority).not.toBe('high');
      expect((await alex.agent.get(`/v1/tasks/GEN-1?workspaceId=${b.id}`).expect(200)).body.priority).toBe('high');

      // Without it, someone in two workspaces is asked for it, on every task route.
      const ask = { code: 'invalid', message: "Pass workspaceId: you're in more than one workspace." };
      expect((await alex.agent.get('/v1/tasks/GEN-1').expect(400)).body.error).toEqual(ask);
      expect((await alex.agent.patch('/v1/tasks/GEN-1').send({ priority: 'low' }).expect(400)).body.error).toEqual(ask);
      expect((await alex.agent.post('/v1/tasks/GEN-1/comments').send({ content: 'Hi' }).expect(400)).body.error).toEqual(ask);
      expect((await alex.agent.get('/v1/tasks/GEN-1/activity').expect(400)).body.error).toEqual(ask);
      expect((await alex.agent.post('/v1/tasks/GEN-1/runs').send({ agent: 'otterflo' }).expect(400)).body.error).toEqual(ask);

      // Someone in one workspace may leave it out.
      const drew = await t.signUp('Drew Foster');
      await join(b.id, drew);
      expect((await drew.agent.get('/v1/tasks/GEN-1').expect(200)).body.title).toBe('Plan the harbor tour');
      await drew.agent.get(`/v1/tasks/GEN-1?workspaceId=${a.id}`).expect(404);

      // An API key uses its own workspace.
      const key = await apiKey(alex, b.id);
      expect((await t.browser().get('/v1/tasks/GEN-1').set('authorization', `Bearer ${key}`).expect(200)).body.title).toBe('Plan the harbor tour');
      await t.browser().get(`/v1/tasks/GEN-1?workspaceId=${a.id}`).set('authorization', `Bearer ${key}`).expect(404);
    });

    it("counts lastActiveAt for the workspace a request names, never the session's active one", async () => {
      const alex = await t.signUp('Alex Morgan');
      const a = await withTask(alex, 'Acme', 'Draft launch emails');
      const b = await withTask(alex, 'Harbor', 'Plan the harbor tour');
      await alex.agent.post('/api/auth/organization/set-active').send({ organizationId: a.id }).expect(200);
      const lastActive = async (workspaceId: string): Promise<Date | null> =>
        (await t.db.query(`SELECT last_active_at FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, alex.userId])).rows[0]
          ?.last_active_at ?? null;
      const clear = async () => {
        await t.db.query(`UPDATE workspace_members SET last_active_at = NULL WHERE user_id = $1`, [alex.userId]);
        for (const ws of [a, b]) t.app.get(MemberActivityService).forget(ws.id, alex.userId);
      };

      await clear();
      await alex.agent.get('/v1/me').expect(200);
      await alex.agent.get(`/v1/workspace-addresses/${a.slug}`).expect(200);
      expect([await lastActive(a.id), await lastActive(b.id)]).toEqual([null, null]);
      await alex.agent.get(`/v1/tasks/GEN-1?workspaceId=${b.id}`).expect(200);
      expect(await lastActive(a.id)).toBeNull();
      expect(await lastActive(b.id)).toBeInstanceOf(Date);

      // /v1/me shows each workspace's own.
      const me = (await alex.agent.get('/v1/me').expect(200)).body as { workspaces: Array<{ id: string; lastActiveAt: string | null }> };
      expect(me.workspaces.map((w) => [w.id, w.lastActiveAt === null ? null : 'set'])).toEqual([
        [a.id, null],
        [b.id, 'set'],
      ]);
      await alex.agent.get(`/v1/workspaces/${a.id}/teams`).expect(200);
      expect(await lastActive(a.id)).toBeInstanceOf(Date);
    });
  });
});
