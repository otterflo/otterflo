// Leaving a workspace in every role, the last owner's 409, API keys going with the people who
// leave or are removed, and this stream's migrations (General teams to saffron, former members'
// keys) run against data that needs them.
import { getDataSourceToken } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GeneralTeamsSaffron1795370000200 } from '../src/database/migrations/1795370000200-GeneralTeamsSaffron.js';
import { RevokeFormerMembersKeys1795370000201 } from '../src/database/migrations/1795370000201-RevokeFormerMembersKeys.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Person = Awaited<ReturnType<TestApp['signUp']>>;
type Key = { id: string; createdBy: { userId: string } };

describe('leaving a workspace, and the keys that go with it (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  /** A workspace with an owner (Alex), an admin (Jordan) and a member (Sam), each with an API key. */
  async function workspace(name: string) {
    const alex = await t.signUp('Alex Morgan');
    const jordan = await t.signUp('Jordan Bailey');
    const sam = await t.signUp('Sam Taylor');
    const { id } = await t.createWorkspace(alex.agent, name);
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin'), ($1, $3, 'member')`, [id, jordan.userId, sam.userId]);
    const keyOf = async (person: Person) => (await person.agent.post(`/v1/workspaces/${id}/api-keys`).send({ name: `${person.userId.slice(0, 4)} key` }).expect(201)).body as { id: string; key: string };
    return { id, alex, jordan, sam, keys: { alex: await keyOf(alex), jordan: await keyOf(jordan), sam: await keyOf(sam) } };
  }
  const allKeys = async (workspaceId: string, person: Person) =>
    ((await person.agent.get(`/v1/workspaces/${workspaceId}/api-keys?scope=all`).expect(200)).body as Key[]).map((key) => key.id);
  const leave = (workspaceId: string, person: Person) => person.agent.delete(`/v1/workspaces/${workspaceId}/members/${person.userId}`);

  it('lets members and admins leave; their keys go, so they drop out of everyone\'s keys', async () => {
    const { id, alex, jordan, sam, keys } = await workspace('Leavers');
    expect(await allKeys(id, alex)).toEqual([keys.sam.id, keys.jordan.id, keys.alex.id]);

    await leave(id, sam).expect(204);
    expect(await allKeys(id, alex)).toEqual([keys.jordan.id, keys.alex.id]);
    await t.browser().get(`/v1/workspaces/${id}`).set('authorization', `Bearer ${keys.sam.key}`).expect(401);

    await leave(id, jordan).expect(204);
    expect(await allKeys(id, alex)).toEqual([keys.alex.id]);
    await jordan.agent.get(`/v1/workspaces/${id}`).expect(404);
    await t.browser().get(`/v1/workspaces/${id}`).set('authorization', `Bearer ${keys.jordan.key}`).expect(401);
  });

  it("lets an owner leave while another owner stays, and tells the last owner why they can't", async () => {
    const { id, alex, jordan, keys } = await workspace('Owners leave');
    const last = await leave(id, alex).expect(409);
    expect(last.body.error).toEqual({ code: 'last_owner', message: 'You are the only owner. Make someone else an owner before you leave.' });
    await alex.agent.get(`/v1/workspaces/${id}`).expect(200);

    await alex.agent.patch(`/v1/workspaces/${id}/members/${jordan.userId}`).send({ role: 'owner' }).expect(200);
    await leave(id, alex).expect(204);
    expect(await allKeys(id, jordan)).not.toContain(keys.alex.id);
    // Jordan is the only owner now.
    expect((await leave(id, jordan).expect(409)).body.error.code).toBe('last_owner');
  });

  it("revokes a removed person's keys for the workspace, and API keys still can't remove people or change roles", async () => {
    const { id, alex, jordan, sam, keys } = await workspace('Removed');
    await alex.agent.delete(`/v1/workspaces/${id}/members/${sam.userId}`).expect(204);
    expect(await allKeys(id, jordan)).toEqual([keys.jordan.id, keys.alex.id]);
    expect((await t.db.query(`SELECT 1 FROM api_keys WHERE id = $1`, [keys.sam.id])).rowCount).toBe(0);

    await t.browser().delete(`/v1/workspaces/${id}/members/${jordan.userId}`).set('authorization', `Bearer ${keys.alex.key}`).expect(403);
    await t.browser().patch(`/v1/workspaces/${id}/members/${jordan.userId}`).set('authorization', `Bearer ${keys.alex.key}`).send({ role: 'member' }).expect(403);
    // Not even to leave.
    await t.browser().delete(`/v1/workspaces/${id}/members/${jordan.userId}`).set('authorization', `Bearer ${keys.jordan.key}`).expect(403);
    expect(await allKeys(id, alex)).toEqual([keys.jordan.id, keys.alex.id]);
  });

  describe('migrations', () => {
    const run = async (migration: { up(queryRunner: unknown): Promise<void> }) => {
      const queryRunner = t.app.get<DataSource>(getDataSourceToken()).createQueryRunner();
      try {
        await migration.up(queryRunner);
      } finally {
        await queryRunner.release();
      }
    };

    it('makes General teams saffron where they still have the old default, indigo', async () => {
      const owner = await t.signUp('Alex Morgan');
      const old = (await t.createWorkspace(owner.agent, 'Old general')).id;
      const chosen = (await t.createWorkspace(owner.agent, 'Chosen color')).id;
      const design = (await owner.agent.post(`/v1/workspaces/${old}/teams`).send({ name: 'Design', color: 'indigo' }).expect(201)).body;
      await t.db.query(`UPDATE teams SET color = 'indigo' WHERE workspace_id = $1 AND is_general`, [old]);
      await t.db.query(`UPDATE teams SET color = 'violet' WHERE workspace_id = $1 AND is_general`, [chosen]);

      await run(new GeneralTeamsSaffron1795370000200());
      const colors = async (workspaceId: string) =>
        ((await owner.agent.get(`/v1/workspaces/${workspaceId}/teams`).expect(200)).body as Array<{ id: string; name: string; color: string }>).map((team) => [team.name, team.color]);
      expect(await colors(old)).toEqual([
        ['General', 'saffron'],
        ['Design', 'indigo'],
      ]);
      expect(await colors(chosen)).toEqual([['General', 'violet']]);
      expect(design.color).toBe('indigo');
    });

    it("deletes the keys of people who left before leaving deleted them, and only those", async () => {
      const { id, alex, sam, keys } = await workspace('Left before');
      // Removed the old way: the membership went, the key stayed.
      await t.db.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [id, sam.userId]);
      // The list leaves it out already: only members' keys show.
      expect(await allKeys(id, alex)).not.toContain(keys.sam.id);
      // A key with the metadata older Better Auth wrote (stringified twice), for a member, stays.
      await t.db.query(`UPDATE api_keys SET metadata = to_json(metadata)::text WHERE id = $1`, [keys.alex.id]);
      // Sam's key for a workspace of their own stays too.
      const own = (await t.createWorkspace(sam.agent, 'Sam at home')).id;
      const ownKey = (await sam.agent.post(`/v1/workspaces/${own}/api-keys`).send({ name: 'Home' }).expect(201)).body as { id: string };

      await run(new RevokeFormerMembersKeys1795370000201());
      const left = async (keyId: string) => (await t.db.query(`SELECT 1 FROM api_keys WHERE id = $1`, [keyId])).rowCount;
      expect(await left(keys.sam.id)).toBe(0);
      expect(await left(keys.alex.id)).toBe(1);
      expect(await left(keys.jordan.id)).toBe(1);
      expect(await left(ownKey.id)).toBe(1);
      expect(await allKeys(id, alex)).toEqual([keys.jordan.id, keys.alex.id]);
    });
  });
});
