import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import { StoragePublicClient } from '../../../storage/services/storage-public.client.js';
import { decodeJwt, generateSigningKeyPair } from '../../../tokens/lib/jwt.js';
import type { SigningKeysService } from '../../../tokens/services/signing-keys.service.js';
import type { StorageAccessService } from '../../../tokens/services/storage-access.service.js';
import { privateRootId } from '../../../chats/lib/chat-files.js';
import { PROJECTS_MOVER, TaskStorageService } from '../task-storage.js';

const workspaceId = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const teamRoot = '5f0e8a2b-3c4d-4e5f-8a6b-7c8d9e0f1a2b';

/** The service over fakes: `teams` holds the team folders' roots of the workspace; `queries` what it asked Postgres. */
function setup(teams: string[] = [teamRoot]) {
  const key = generateSigningKeyPair();
  const queries: unknown[][] = [];
  const env = { STORAGE_INTERNAL_URL: 'http://storage.test' } as Env;
  const service = new TaskStorageService(
    {} as StorageAccessService,
    new StoragePublicClient(env),
    { signingKey: async () => key } as unknown as SigningKeysService,
    env,
    {
      query: async (_sql: string, params: unknown[]) => {
        queries.push(params);
        return params[0] === workspaceId && teams.includes(params[1] as string) ? [{ '?column?': 1 }] : [];
      },
    } as unknown as DataSource,
  );
  /** The claims of the token a TaskStorage holds. */
  const claimsOf = (storage: object) => decodeJwt((storage as unknown as { token: string }).token).payload;
  return { service, queries, claimsOf };
}

describe("the projects mover's access (contracts/tasks-api.md, \"The projects folder\")", () => {
  it('lists and writes in one team folder, as Otterflo, and nothing else', async () => {
    const { service, claimsOf } = setup();
    const claims = claimsOf(await service.forProjectsMove(workspaceId, teamRoot));
    expect(claims).toMatchObject({ sub: PROJECTS_MOVER.userId, name: 'Otterflo', ws: workspaceId, aud: 'otterflo-storage' });
    // One root, by id: never "*", never read (it moves folders unopened).
    expect(claims.roots).toEqual({ [teamRoot]: ['list', 'write'] });
    // No agent, run or device: changes are Otterflo's own.
    expect(claims).not.toHaveProperty('act');
    expect(claims).not.toHaveProperty('run');
    expect(claims).not.toHaveProperty('dev');
    expect((claims.exp as number) - (claims.iat as number)).toBe(600);
  });

  it('reads too only when asked, to rewrite task files there, still in that one team folder', async () => {
    const { service, claimsOf, queries } = setup();
    const claims = claimsOf(await service.forProjectsMove(workspaceId, teamRoot, { readTaskFiles: true }));
    expect(claims).toMatchObject({ sub: PROJECTS_MOVER.userId, name: 'Otterflo' });
    expect(claims.roots).toEqual({ [teamRoot]: ['list', 'read', 'write'] });
    // Checked against the workspace's team folders the same way.
    expect(queries).toEqual([[workspaceId, teamRoot]]);
    await expect(service.forProjectsMove(workspaceId, privateRootId(), { readTaskFiles: true })).rejects.toThrow(/team folders only/);
  });

  it("never reaches a private root, nor a root that is not one of the workspace's team folders", async () => {
    const { service, queries } = setup();
    // A chat's files or a person's own: refused before anything is asked.
    await expect(service.forProjectsMove(workspaceId, privateRootId())).rejects.toThrow(/team folders only/);
    await expect(service.forProjectsMove(workspaceId, '*')).rejects.toThrow(/team folders only/);
    await expect(service.forProjectsMove('not-a-workspace', teamRoot)).rejects.toThrow(/team folders only/);
    expect(queries).toEqual([]);
    // Another workspace's team folder, or a root no team owns.
    await expect(service.forProjectsMove('7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b', teamRoot)).rejects.toThrow(/team folders only/);
    await expect(service.forProjectsMove(workspaceId, '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e')).rejects.toThrow(/team folders only/);
    expect(queries).toHaveLength(2);
  });
});
