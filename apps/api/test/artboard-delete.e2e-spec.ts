// Deleting a whole artboard asks a person first (contracts/design.md, "Agents: the design tools"):
// a run's call and one from a person's own computer, whatever the rules and the mode allow. Layers
// go without a card, Off stays off, and a call that can't go ahead asks nobody. The test plays the
// runner, as test/designs.e2e-spec.ts does.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { parseArtboard } from '@otterflo/design';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;
process.env.MCP_APPROVAL_TIMEOUT_SECONDS = '20';

type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };
type Person = Awaited<ReturnType<TestApp['signUp']>> & { key: string };

describe('deleting a whole artboard asks a person (e2e)', () => {
  let t: TestApp;
  let ws: string;
  /** Owner. */
  let alex: Person;
  /** A member of General only. */
  let sam: Person;
  let marketing: Json;
  /** Alex's own computer: Claude Code with an API key. */
  let own: Client;
  const clients: Client[] = [];
  let made = 0;

  const join = async (person: Awaited<ReturnType<TestApp['signUp']>>): Promise<Person> => ({
    ...person,
    key: (await person.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Tests' }).expect(201)).body.key as string,
  });
  const connect = async (path: string, token: string, name: string) => {
    const client = new Client({ name, version: '2.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}${path}`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    clients.push(client);
    return client;
  };
  const call = (client: Client, name: string, args: Json) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text) as Json;
  };
  const errorOf = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBe(true);
    return result.content[0]!.text;
  };
  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const contextOf = async (runId: string) =>
    (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const runOf = async (runId: string) => (await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body as Json;
  /** The run going, and its agent's MCP client. */
  const started = async (runId: string) => {
    const context = await contextOf(runId);
    await emit(runId, 'run.started', { run: await runOf(runId) });
    await eventually(async () => ((await runOf(runId)).status === 'running' ? true : undefined));
    return connect('/internal/mcp', context.mcp.token as string, 'opencode');
  };
  /** A task run of Alex's in Marketing: in Auto, or the mode given. */
  const taskRun = async (mode = 'auto') => {
    const taskId = (await alex.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: marketing.id, title: 'Tidy the posts' }).expect(201)).body.id as string;
    const run = (await alex.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent: 'otterflo', mode }).expect(201)).body as Json;
    expect(run.mode).toBe(mode);
    return { runId: run.id as string, agent: await started(run.id as string) };
  };
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, changedFiles: [] });
    await eventually(async () => ((await runOf(runId)).finishedAt ? true : undefined));
  };
  /** The one card waiting for Alex. */
  const waiting = () =>
    eventually(async () => {
      const cards = (await alex.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body as Json[];
      expect(cards.length).toBeLessThanOrEqual(1);
      return cards[0];
    });
  const answer = async (card: Json, decision: string) => (await alex.agent.post(`/v1/approvals/${card.id}`).send({ decision }).expect(200)).body as Json;
  /** Every card there ever was: a call that asks nobody leaves this as it is. */
  const cardCount = async () => Number((await t.db.query(`SELECT count(*) AS n FROM approvals`)).rows[0].n);
  const setRule = (tool: string, rule: string, personal = false) => alex.agent.put(`/v1/workspaces/${ws}/tool-rules`).send({ tool, rule, ...(personal ? { personal: true } : {}) }).expect(200);

  /** A new design with three artboards, Instagram post first. */
  const newDesign = async () => {
    const path = `/Marketing/Campaign/Posts ${++made}`;
    const design = json(await call(own, 'design_create', { path, template: 'social-posts' }));
    const [instagram, linkedin, story] = (design.artboards as Json[]).map((artboard) => artboard.id as string);
    return { path, name: `Posts ${made}`, instagram: instagram!, linkedin: linkedin!, story: story! };
  };
  const namesIn = async (path: string) => (json(await call(own, 'design_get_info', { path })).artboards as Json[]).map((artboard) => artboard.name as string);
  /** The ids of an artboard's top layers. */
  const layersOf = async (path: string, artboard: string) => {
    const html = (await call(own, 'design_get_html', { path, artboard })).content[1]!.text;
    return parseArtboard(html).root.children.filter((child) => child.type === 'element').map((child) => (child as Json).oid as string);
  };

  beforeAll(async () => {
    t = await startTestApp();
    const owner = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(owner.agent, 'Acme')).id;
    alex = await join(owner);
    const member = await t.signUp('Sam Taylor');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, member.userId]);
    sam = await join(member);
    marketing = (await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body as Json;
    // Everything allowed, as far as rules and modes go: the workspace's, the tool's own, Alex's, and Full access.
    await alex.agent.patch(`/v1/workspaces/${ws}/agent-settings`).send({ maxRunMode: 'full_access' }).expect(200);
    await setRule('*', 'allowed');
    await setRule('design_delete_nodes', 'allowed');
    await setRule('design_delete_nodes', 'allowed', true);
    own = await connect('/mcp', alex.key, 'claude-code');
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await t?.close();
  });

  it('waits for a yes in a run in Auto and in Full access, with every tool allowed, and says what would go', async () => {
    for (const mode of ['auto', 'full_access']) {
      const design = await newDesign();
      const { runId, agent } = await taskRun(mode);
      const args = { path: design.path, artboard: design.story, oids: [design.story] };
      const denied = call(agent, 'design_delete_nodes', args);
      const card = await waiting();
      expect(card).toMatchObject({
        runId,
        tool: 'design_delete_nodes',
        title: `Delete the artboard “Story” from “${design.name}”`,
        details: `Otterflo wants to delete the whole artboard “Story”, with everything on it, from the design “${design.name}” in /Marketing/Campaign.`,
        input: args,
        requestedFor: { userId: alex.userId },
      });
      expect(await namesIn(design.path)).toEqual(['Instagram post', 'LinkedIn post', 'Story']);
      await answer(card, 'deny');
      expect(errorOf(await denied)).toMatch(/said no to design_delete_nodes/);
      expect(await namesIn(design.path)).toEqual(['Instagram post', 'LinkedIn post', 'Story']);

      const allowed = call(agent, 'design_delete_nodes', args);
      await answer(await waiting(), 'allow_once');
      expect(json(await allowed)).toEqual({ deleted: [design.story], missing: [] });
      expect(await namesIn(design.path)).toEqual(['Instagram post', 'LinkedIn post']);
      await finish(runId);
    }
  });

  it("waits for a yes from a person's own computer too", async () => {
    const design = await newDesign();
    const held = call(own, 'design_delete_nodes', { path: design.path, artboard: design.linkedin, oids: [design.linkedin] });
    const card = await waiting();
    expect(card).toMatchObject({
      runId: null,
      agent: { id: 'claude-code', name: 'Claude Code' },
      title: `Delete the artboard “LinkedIn post” from “${design.name}”`,
      details: `Claude Code wants to delete the whole artboard “LinkedIn post”, with everything on it, from the design “${design.name}” in /Marketing/Campaign.`,
    });
    expect(await namesIn(design.path)).toContain('LinkedIn post');
    // The key itself can't answer: only Alex, signed in.
    const viaKey = await fetch(`${t.url}/v1/approvals/${card.id}`, { method: 'POST', headers: { authorization: `Bearer ${alex.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'allow_once' }) });
    expect(viaKey.status).toBe(403);
    await answer(card, 'allow_once');
    expect(json(await held)).toEqual({ deleted: [design.linkedin], missing: [] });
    expect(await namesIn(design.path)).toEqual(['Instagram post', 'Story']);
  });

  it('counts Always allow as Allow once: no rule is saved, and the next artboard asks again', async () => {
    const design = await newDesign();
    const { runId, agent } = await taskRun();
    // Alex has deletes ask, layers too: an answer about an artboard says nothing about layers.
    await setRule('design_delete_nodes', 'ask', true);
    const first = call(agent, 'design_delete_nodes', { path: design.path, artboard: design.story, oids: [design.story] });
    expect(await answer(await waiting(), 'always_allow')).toMatchObject({ status: 'allowed', decision: 'allow_once' });
    expect(json(await first).deleted).toEqual([design.story]);
    const rules = (await alex.agent.get(`/v1/workspaces/${ws}/tool-rules`).expect(200)).body as { personal: Array<{ tool: string; rule: string }> };
    expect(rules.personal.find((rule) => rule.tool === 'design_delete_nodes')).toMatchObject({ rule: 'ask' });
    await setRule('design_delete_nodes', 'allowed', true);

    const second = call(agent, 'design_delete_nodes', { path: design.path, artboard: design.linkedin, oids: [design.linkedin] });
    await answer(await waiting(), 'deny');
    errorOf(await second);
    expect(await namesIn(design.path)).toEqual(['Instagram post', 'LinkedIn post']);
    await finish(runId);
  });

  it('asks whichever way the artboard is named, with layers in the same call, and in a design made before', async () => {
    const design = await newDesign();
    const old = '/Marketing/Campaign/old.design';
    json(
      await call(own, 'write_file', {
        path: `${old}/artboards/k3f9x2ab.html`,
        content: '<div data-artboard data-oid="k3f9x2ab" data-name="Banner" style="width: 728px; height: 90px;"><p>Old</p></div>',
      }),
    );
    const layers = await layersOf(design.path, design.story);
    expect(layers.length).toBeGreaterThan(0);
    const { runId, agent } = await taskRun();
    for (const [args, title] of [
      [{ path: design.path, artboard: 'sToRy', oids: [design.story] }, `Delete the artboard “Story” from “${design.name}”`],
      [{ path: design.path, artboard: design.story, oids: [layers[0], design.story] }, `Delete the artboard “Story” from “${design.name}”`],
      // The file is still named after its id there.
      [{ path: old, artboard: 'k3f9x2ab', oids: ['k3f9x2ab'] }, 'Delete the artboard “Banner” from “old”'],
    ] as Array<[Json, string]>) {
      const held = call(agent, 'design_delete_nodes', args);
      const card = await waiting();
      expect(card.title).toBe(title);
      await answer(card, 'deny');
      errorOf(await held);
    }
    expect(await namesIn(design.path)).toContain('Story');
    expect(await layersOf(design.path, design.story)).toEqual(layers);
    expect(await namesIn(old)).toEqual(['Banner']);

    const held = call(agent, 'design_delete_nodes', { path: old, artboard: 'Banner', oids: ['k3f9x2ab'] });
    await answer(await waiting(), 'allow_once');
    expect(json(await held).deleted).toEqual(['k3f9x2ab']);
    expect(await namesIn(old)).toEqual([]);
    await finish(runId);
  });

  it('deletes layers without a card, all of an artboard’s too', async () => {
    const design = await newDesign();
    const { runId, agent } = await taskRun();
    const before = await cardCount();
    const layers = await layersOf(design.path, design.story);
    expect(json(await call(agent, 'design_delete_nodes', { path: design.path, artboard: design.story, oids: layers })).deleted).toEqual(layers);
    const [layer] = await layersOf(design.path, design.instagram);
    expect(json(await call(own, 'design_delete_nodes', { path: design.path, artboard: design.instagram, oids: [layer] })).deleted).toEqual([layer]);
    expect(await namesIn(design.path)).toEqual(['Instagram post', 'LinkedIn post', 'Story']);
    expect(await cardCount()).toBe(before);
    await finish(runId);
  });

  it('stays off where it is Off: not listed, refused, and nobody is asked', async () => {
    const design = await newDesign();
    const before = await cardCount();
    await setRule('design_delete_nodes', 'off');
    try {
      const { runId, agent } = await taskRun('full_access');
      const args = { path: design.path, artboard: design.story, oids: [design.story] };
      for (const client of [agent, own]) {
        expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain('design_delete_nodes');
        expect(errorOf(await call(client, 'design_delete_nodes', args))).toMatch(/turned off/);
      }
      await finish(runId);
    } finally {
      await setRule('design_delete_nodes', 'allowed');
    }
    expect(await cardCount()).toBe(before);
    expect(await namesIn(design.path)).toContain('Story');
  });

  it('asks nobody about a call that can’t go ahead', async () => {
    const design = await newDesign();
    // In a team folder the run's task isn't in.
    json(await call(own, 'design_create', { path: '/General/Offsite deck', template: 'social-posts' }));
    const offsite = (json(await call(own, 'design_get_info', { path: '/General/Offsite deck' })).artboards as Json[])[0]!;
    const { runId, agent } = await taskRun();
    const before = await cardCount();
    const remove = async (args: Json) => errorOf(await call(agent, 'design_delete_nodes', args));
    expect(await remove({ path: '/Marketing/Nowhere', artboard: design.story, oids: [design.story] })).toMatch(/^No design at \/Marketing\/Nowhere/);
    expect(await remove({ path: design.path, artboard: 'Poster', oids: [design.story] })).toMatch(/^No artboard "Poster"/);
    const outside = await remove({ path: '/General/Offsite deck', artboard: offsite.id, oids: [offsite.id] });
    expect(outside).toMatch(/^No design at \/General\/Offsite deck/);
    expect(outside).not.toContain(offsite.name);
    // Another artboard's id, which a rename could make the named one's.
    expect(await remove({ path: design.path, artboard: 'Story', oids: [design.linkedin] })).toMatch(/^[a-z0-9]{8} isn't a layer of the artboard/);
    expect(await cardCount()).toBe(before);
    expect(await namesIn(design.path)).toEqual(['Instagram post', 'LinkedIn post', 'Story']);
    expect(await namesIn('/General/Offsite deck')).toContain(offsite.name);
    await finish(runId);
  });

  it('takes a yes for the artboard on the card only, whatever is called by its name by then', async () => {
    const design = await newDesign();
    const { runId, agent } = await taskRun();
    const held = call(agent, 'design_delete_nodes', { path: design.path, artboard: 'Story', oids: [design.story] });
    const card = await waiting();
    // While it waits, the names change places.
    json(await call(own, 'design_rename_nodes', { path: design.path, artboard: design.story, names: { [design.story]: 'Launch story' } }));
    json(await call(own, 'design_rename_nodes', { path: design.path, artboard: design.linkedin, names: { [design.linkedin]: 'Story' } }));
    await answer(card, 'allow_once');
    expect(json(await held)).toEqual({ deleted: [], missing: [design.story] });
    expect((await namesIn(design.path)).sort()).toEqual(['Instagram post', 'Launch story', 'Story']);
    // Both ids in one call would let that yes reach the other one, so a call deletes one artboard.
    const before = await cardCount();
    for (const [artboard, other] of [[design.story, design.linkedin], [design.linkedin, design.story]] as const) {
      expect(errorOf(await call(agent, 'design_delete_nodes', { path: design.path, artboard, oids: [design.linkedin, design.story] }))).toBe(
        `${other} isn't a layer of the artboard ${artboard}, nor that artboard's own id. One call deletes one artboard: give its id as artboard and in oids.`,
      );
    }
    expect(await cardCount()).toBe(before);
    await finish(runId);
  });

  it('shows the card’s names to no one who can’t open the folder', async () => {
    const design = await newDesign();
    const chatId = (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title: 'Campaign' }).expect(201)).body.id as string;
    const runId = (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content: 'Drop the story.', agent: { id: 'otterflo' } }).expect(201)).body.runId as string;
    const agent = await started(runId);
    const held = call(agent, 'design_delete_nodes', { path: design.path, artboard: design.story, oids: [design.story] });
    const card = await waiting();
    await answer(card, 'deny');
    errorOf(await held);
    await finish(runId);
    // Sam gets the chat, and isn't in Marketing.
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'reply' }] }).expect(200);
    const read = async (person: Person) => {
      const res = await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${person.key}` } });
      expect(res.status).toBe(200);
      return res.text();
    };
    expect(await read(alex)).toContain(`Delete the artboard “Story” from “${design.name}”`);
    const seen = await read(sam);
    expect(seen).toContain('approval.requested');
    for (const word of ['Story', design.name, 'design_delete_nodes', design.story]) expect(seen, word).not.toContain(word);
    await sam.agent.get(`/v1/approvals/${card.id}`).expect(404);
    await sam.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(404);
    expect((await sam.agent.get(`/v1/workspaces/${ws}/approvals?status=all`).expect(200)).body).toEqual([]);
  });
});
