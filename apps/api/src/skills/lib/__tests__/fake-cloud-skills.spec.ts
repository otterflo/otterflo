import { describe, expect, it } from 'vitest';
import { CloudClient } from '../../../cloud/lib/cloud-client.js';
import { FakeCloud } from '../../../cloud/lib/fake-cloud.js';
import { FakeCloudSkills } from '../fake-cloud-skills.js';
import { readSkillCatalog, SKILL_CATALOG_PATH } from '../skill-catalog.js';
import { BUNDLED_SKILLS } from '../verified-skills.js';

const SERVER = '0b9c2f3e-1d4a-4c5b-9e8f-7a6b5c4d3e2f';

function linked(seed?: unknown, key?: string) {
  const fake = new FakeCloud();
  const skills = new FakeCloudSkills(fake, seed);
  skills.attach();
  const issued = fake.issueKey({});
  const client = new CloudClient({
    baseUrl: 'https://cloud.otterflo.example',
    transport: fake.transport,
    version: '2026.12.0',
    credentials: async () => ({ authorization: `Bearer ${key ?? issued.key}`, serverId: SERVER }),
  });
  return { skills, client };
}

describe("the fake cloud's verified skills", () => {
  it('answers the bundled list at GET /v1/catalog/skills, cacheable for 10 minutes', async () => {
    const { client, skills } = linked();
    const answer = await client.request({ method: 'GET', path: SKILL_CATALOG_PATH });
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('max-age=600');
    expect(readSkillCatalog(answer.body)).toEqual(BUNDLED_SKILLS);
    expect(skills.reads).toBe(1);
  });

  it("answers the seed's list when it has one", async () => {
    const seed = { version: 'seeded', skills: [{ ...BUNDLED_SKILLS.skills[0] }] };
    const { client } = linked(seed);
    const answer = await client.request({ method: 'GET', path: SKILL_CATALOG_PATH });
    expect(readSkillCatalog(answer.body)?.version).toBe('seeded');
  });

  it('refuses a request without a key it knows', async () => {
    const { client } = linked(undefined, 'ofck_test_refused_0000');
    await expect(client.request({ method: 'GET', path: SKILL_CATALOG_PATH })).rejects.toMatchObject({ status: 401 });
  });

  it('has no other routes', async () => {
    const { client } = linked();
    await expect(client.request({ method: 'POST', path: SKILL_CATALOG_PATH, body: {}, idempotencyKey: 'k1' })).rejects.toMatchObject({ status: 404 });
  });
});
