// Settings › Skills (contracts/skills.md, "Settings › Skills"), saved twice at the same moment: a
// save changes what it was asked to change and nothing else, so "Ask first" doesn't become "Save it"
// again because somebody changed another switch.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './setup/test-app.js';
import { savedMeanwhile } from './setup/two-saves.js';

type Json = Record<string, any>;
type Person = Awaited<ReturnType<TestApp['signUp']>>;

describe('skill settings saved twice at once (e2e)', () => {
  let t: TestApp;
  let alex: Person;
  let ws: string;

  const patch = (body: Json) => alex.agent.patch(`/v1/workspaces/${ws}/skills/settings`).send(body);
  const stored = async (): Promise<Json> => {
    const { agentsSave, offerToSave, imports, workspaceMode } = (await alex.agent.get(`/v1/workspaces/${ws}/skills/settings`).expect(200)).body;
    return { agentsSave, offerToSave, imports, workspaceMode };
  };

  const START = { agentsSave: true, offerToSave: true, imports: { github: true, upload: true }, workspaceMode: 'auto' };

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await t.db.query('DELETE FROM skill_settings WHERE workspace_id = $1', [ws]);
    expect(await stored()).toEqual(START);
  });

  it.each<[string, Json, Json]>([
    ['whether agents save skills', { agentsSave: false }, { ...START, agentsSave: false }],
    ['whether agents offer to', { offerToSave: false }, { ...START, offerToSave: false }],
    ['imports from GitHub', { imports: { github: false } }, { ...START, imports: { github: false, upload: true } }],
    ['imports from a file', { imports: { upload: false } }, { ...START, imports: { github: true, upload: false } }],
    ['when agents ask', { workspaceMode: 'ask' }, { ...START, workspaceMode: 'ask' }],
  ])('changes %s, and leaves the rest', async (_, body, first) => {
    // Nobody has saved any yet.
    expect((await patch(body).expect(200)).body).toMatchObject(first);

    // Everything else was changed at the same moment.
    const others = { agentsSave: false, offerToSave: false, imports: { github: false, upload: false }, workspaceMode: 'ask' };
    const back = { ...START, ...body, imports: { ...START.imports, ...body.imports } };
    await patch(back).expect(200);
    await savedMeanwhile(
      t,
      `SELECT 1 FROM skill_settings WHERE workspace_id = '${ws}' FOR UPDATE`,
      (db) => db.query(`UPDATE skill_settings SET agents_save = false, offer_to_save = false, import_github = false, import_upload = false, mode = 'ask' WHERE workspace_id = $1`, [ws]),
      () => patch(body).expect(200),
    );
    expect(await stored()).toEqual({ ...others, ...body, imports: { ...others.imports, ...body.imports } });
  });

  it("keeps the workspace's own imports while this server allows none", async () => {
    const { SkillsService } = await import('../src/skills/services/skills.service.js');
    const env = (t.app.get(SkillsService) as unknown as { env: { SKILLS_IMPORTS: string } }).env;
    const allowed = env.SKILLS_IMPORTS;
    try {
      env.SKILLS_IMPORTS = 'none';
      expect((await patch({ offerToSave: false }).expect(200)).body.imports).toEqual({ github: false, upload: false });
    } finally {
      env.SKILLS_IMPORTS = allowed;
    }
    expect(await stored()).toEqual({ ...START, offerToSave: false });
  });
});
