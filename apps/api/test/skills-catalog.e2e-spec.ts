// Verified skills (contracts/skills-catalog.md), end to end on the fake cloud: the list read from
// Otterflo Cloud on a linked server (the key from the environment), its cards with the copy each
// person can open, adding one as a Verified copy, and the copy becoming the workspace's own once it
// is edited. Acme Studio: Alex (owner), Dana (member). No request leaves the test.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SkillCatalogService } from '../src/skills/services/skill-catalog.service.js';
import { BUNDLED_SKILLS } from '../src/skills/lib/verified-skills.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

const EXTRA = {
  id: 'weekly-standup-notes',
  title: 'Weekly standup notes',
  category: 'operations',
  summary: 'The week in five lines.',
  worksWith: ['slack'],
  body: '---\nname: weekly-standup-notes\ndescription: Write the weekly standup notes. Use this every Monday.\n---\n\n# Weekly standup notes\n\n1. Read last week\'s notes.\n2. List what shipped.\n',
  updatedAt: '2026-12-20T00:00:00.000Z',
};

describe('verified skills (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let alex: Person;
  let dana: Person;

  const catalog = async (person: Person) => (await person.agent.get(`/v1/workspaces/${ws}/skills/catalog`).expect(200)).body as Json;
  const add = (person: Person, id: string, body: Json = {}) => person.agent.post(`/v1/workspaces/${ws}/skills/catalog/${id}/add`).send(body);

  beforeAll(async () => {
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', OTTERFLO_CLOUD_KEY: 'ofck_test_catalog_0001abcd' } });
    // What Otterflo Cloud lists now: the release's skills and one added since.
    t.app.get(SkillCatalogService).fake!.list = { version: '2026-12-20', skills: [...BUNDLED_SKILLS.skills, EXTRA as (typeof BUNDLED_SKILLS.skills)[number]] };
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme Studio')).id;
    dana = await t.signUp('Dana Brooks');
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, dana.userId]);
    // Dana's Private, as her first storage token makes it.
    await dana.agent.post(`/v1/workspaces/${ws}/storage-token`).expect(200);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("lists Otterflo Cloud's verified skills, cards without their bodies, none added yet", async () => {
    const list = await catalog(alex);
    expect(list).toMatchObject({ version: '2026-12-20', source: 'cloud' });
    expect(list.skills).toHaveLength(BUNDLED_SKILLS.skills.length + 1);
    expect(list.skills.find((skill: Json) => skill.id === 'weekly-standup-notes')).toEqual({ ...EXTRA, body: undefined, added: null });
    for (const skill of list.skills) {
      expect(skill).not.toHaveProperty('body');
      expect(skill.added).toBeNull();
    }
  });

  let research: Json;

  it('adds one to the workspace as a Verified copy that remembers where it came from', async () => {
    research = (await add(alex, 'research-a-company').expect(201)).body;
    expect(research).toMatchObject({
      title: 'Research a company',
      name: 'research-a-company',
      scope: 'workspace',
      state: 'on',
      weekUses: 0,
      catalog: { id: 'research-a-company', title: 'Research a company', category: 'research', version: '2026-12-20', verified: true },
      source: { kind: 'import', importedFrom: { kind: 'catalog', id: 'research-a-company', skillVersion: research.version } },
      scan: { status: 'passed' },
    });
    expect(research.description).toMatch(/^Write a one-page brief on a company/);
    const detail = (await alex.agent.get(`/v1/workspaces/${ws}/skills/${research.id}`).expect(200)).body;
    expect(detail.instructions).toContain('# Research a company');
    // The list says it's added, with the copy to open.
    expect((await catalog(alex)).skills.find((skill: Json) => skill.id === 'research-a-company').added).toBe(research.id);
    // Recently changed shows it as imported.
    const recent = (await alex.agent.get(`/v1/workspaces/${ws}/skills/recent`).expect(200)).body.items as Json[];
    expect(recent.find((item) => item.skill.id === research.id)?.change).toBe('imported');
  });

  it('refuses a second copy in the same place (409) and an entry the list does not have (404)', async () => {
    await add(alex, 'research-a-company').expect(409);
    await add(alex, 'not-a-verified-skill').expect(404);
  });

  it("keeps the workspace's own place to owners and admins; a member adds to their Private", async () => {
    await add(dana, 'weekly-standup-notes').expect(403);
    const mine = (await add(dana, 'weekly-standup-notes', { scope: 'personal' }).expect(201)).body;
    expect(mine).toMatchObject({ scope: 'personal', catalog: { id: 'weekly-standup-notes', verified: true } });
    // Each person's list names the copy they can open.
    expect((await catalog(dana)).skills.find((skill: Json) => skill.id === 'weekly-standup-notes').added).toBe(mine.id);
    expect((await catalog(alex)).skills.find((skill: Json) => skill.id === 'weekly-standup-notes').added).toBeNull();
    expect((await catalog(dana)).skills.find((skill: Json) => skill.id === 'research-a-company').added).toBe(research.id);
  });

  it("becomes the workspace's own once edited: no longer verified, still based on its entry", async () => {
    const edited = (await alex.agent.patch(`/v1/workspaces/${ws}/skills/${research.id}`).send({ instructions: '# Research a company\n\nOur own way now.', baseVersion: research.version }).expect(200)).body;
    expect(edited.version).toBeGreaterThan(research.version);
    expect(edited.catalog).toEqual({ id: 'research-a-company', title: 'Research a company', category: 'research', version: '2026-12-20', verified: false });
  });

  it('is for people signed in: the list is read with the workspace, adding needs a person', async () => {
    const stranger = await t.signUp('Casey Foster');
    await stranger.agent.get(`/v1/workspaces/${ws}/skills/catalog`).expect(404);
    await stranger.agent.post(`/v1/workspaces/${ws}/skills/catalog/research-a-company/add`).send({}).expect(404);
  });
});
