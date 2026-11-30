// An approval card's own page (contracts/agents-anywhere.md, "Asking", "Screens"): the link an
// agent's terminal shows for URL elicitation, `<WEB_URL>/w/<slug>/approvals/<id>`, reads the card
// with `GET /v1/approvals/:id`. Only the person it asks may read it; anyone else, and an id that
// isn't a card, get 404. A local session's card says which agent asks, on which device.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';

describe('an approval card for its own page (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let sam: Awaited<ReturnType<TestApp['signUp']>>;
  let keyId: string;

  /** A local session's card, as the MCP server makes one for a key's call that asks. */
  const card = async (over: { expiresIn?: string } = {}) => {
    const rows = await t.db.query(
      `INSERT INTO approvals (id, workspace_id, requested_for, api_key_id, tool, title, details, input, source, agent, expires_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'write_file', 'Save plan.md', 'Claude Code wants to save /General/plan.md.', $4, 'mcp', $5, now() + $6::interval)
       RETURNING id`,
      [ws, alex.userId, keyId, JSON.stringify({ path: '/General/plan.md', content: '# Plan' }), JSON.stringify({ id: 'claude-code', name: 'Claude Code', device: 'Alex’s Mac' }), over.expiresIn ?? '10 minutes'],
    );
    return (rows.rows ?? rows)[0].id as string;
  };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    sam = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    keyId = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Claude Code' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  it('shows the card to its person, with the agent and device that ask, and only to them', async () => {
    const id = await card();
    const shown = (await alex.agent.get(`/v1/approvals/${id}`).expect(200)).body;
    expect(shown).toMatchObject({
      id,
      runId: null,
      tool: 'write_file',
      title: 'Save plan.md',
      status: 'pending',
      requestedFor: { userId: alex.userId, name: 'Alex Morgan' },
      agent: { id: 'claude-code', name: 'Claude Code', device: 'Alex’s Mac' },
      run: null,
    });
    expect(Date.parse(shown.expiresAt)).toBeGreaterThan(Date.now());
    await sam.agent.get(`/v1/approvals/${id}`).expect(404);
    await alex.agent.get('/v1/approvals/not-a-card').expect(404);
    await alex.agent.get('/v1/approvals/9b2f7c1e-0000-4000-8000-000000000000').expect(404);

    // Answered: the page shows the answer.
    await alex.agent.post(`/v1/approvals/${id}`).send({ decision: 'deny', message: 'Not that folder.' }).expect(200);
    expect((await alex.agent.get(`/v1/approvals/${id}`).expect(200)).body).toMatchObject({ status: 'denied', decision: 'deny', message: 'Not that folder.' });
  });

  it('shows an expired card as it is, past its time', async () => {
    const id = await card({ expiresIn: '-1 minute' });
    const shown = (await alex.agent.get(`/v1/approvals/${id}`).expect(200)).body;
    expect(Date.parse(shown.expiresAt)).toBeLessThan(Date.now());
    await alex.agent.post(`/v1/approvals/${id}`).send({ decision: 'allow_once' }).expect(409);
  });
});
