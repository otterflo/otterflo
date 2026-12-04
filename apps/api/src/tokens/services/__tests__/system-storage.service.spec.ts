import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { privateRootId } from '../../../chats/lib/chat-files.js';
import type { Env } from '../../../config/lib/env.js';
import { StoragePublicClient } from '../../../storage/services/storage-public.client.js';
import { OTTERFLO_SYSTEM } from '../../lib/access-token.js';
import { decodeJwt, generateSigningKeyPair } from '../../lib/jwt.js';
import type { SigningKeysService } from '../signing-keys.service.js';
import { SystemStorageService } from '../system-storage.service.js';

const workspaceId = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const marketing = '5f0e8a2b-3c4d-4e5f-8a6b-7c8d9e0f1a2b';
const general = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e';

/** The service over fakes: the workspace's team folders are Marketing and General; `queries` what it asked Postgres. */
function setup() {
  const key = generateSigningKeyPair();
  const queries: unknown[][] = [];
  const teams = [
    { root_id: marketing, name: 'Marketing', is_general: false },
    { root_id: general, name: 'General', is_general: true },
  ];
  const service = new SystemStorageService(
    { signingKey: async () => key } as unknown as SigningKeysService,
    new StoragePublicClient({ STORAGE_INTERNAL_URL: 'http://storage.test' } as Env),
    {
      query: async (sql: string, params: unknown[]) => {
        queries.push(params);
        if (params[0] !== workspaceId) return [];
        return sql.includes('lower(name)') ? teams.filter((team) => team.name.toLowerCase() === String(params[1]).toLowerCase()) : teams.filter((team) => team.root_id === params[1]);
      },
    } as unknown as DataSource,
  );
  const claimsOf = (session: object) => decodeJwt((session as unknown as { token: string }).token).payload;
  return { service, queries, claimsOf };
}

describe("Otterflo's own storage tokens", () => {
  it('reach one team folder, as Otterflo, with the actions asked for and nothing else', async () => {
    const { service, claimsOf } = setup();
    const claims = claimsOf((await service.forTeamFolder(workspaceId, marketing, ['list', 'read', 'write']))!);
    expect(claims).toMatchObject({ sub: OTTERFLO_SYSTEM.userId, name: 'Otterflo', ws: workspaceId, aud: 'otterflo-storage' });
    expect(claims.roots).toEqual({ [marketing]: ['list', 'read', 'write'] });
    expect(claims).not.toHaveProperty('act');
    expect(claims).not.toHaveProperty('run');
    expect((claims.exp as number) - (claims.iat as number)).toBe(600);
    expect(claimsOf((await service.forTeamFolder(workspaceId, marketing, ['list', 'write']))!).roots).toEqual({ [marketing]: ['list', 'write'] });
  });

  it('never reach a private root, "*", or a root that is not one of the workspace’s team folders', async () => {
    const { service, queries } = setup();
    expect(await service.forTeamFolder(workspaceId, privateRootId(), ['list', 'read', 'write'])).toBeNull();
    expect(await service.forTeamFolder(workspaceId, '*', ['list'])).toBeNull();
    expect(queries).toEqual([]);
    expect(await service.forTeamFolder('7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b', marketing, ['list'])).toBeNull();
    expect(await service.forTeamFolder(workspaceId, '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', ['list'])).toBeNull();
  });

  it('find a team folder by its name, in any case', async () => {
    const { service } = setup();
    expect(await service.teamFolderNamed(workspaceId, 'general')).toEqual({ rootId: general, name: 'General', isGeneral: true });
    expect(await service.teamFolderNamed(workspaceId, 'Finance')).toBeNull();
  });
});
