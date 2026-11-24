import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { Env } from '../../../config/lib/env.js';
import type { TeamsService } from '../../../teams/services/teams.service.js';
import type { WorkspaceAccessService } from '../../../workspaces/services/workspace-access.service.js';
import type { AccessTokensService } from '../access-tokens.service.js';
import { StorageAccessService } from '../storage-access.service.js';

const workspaceId = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const runId = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const opencode = { id: 'opencode', name: 'OpenCode' };

/** The service over fakes; `minted` holds what each token was minted with. */
function setup() {
  const minted: Array<Parameters<AccessTokensService['mint']>[0]> = [];
  const service = new StorageAccessService(
    { membership: async () => ({ role: 'owner' }) } as unknown as WorkspaceAccessService,
    { memberRootIds: async () => [] } as unknown as TeamsService,
    {
      mint: async (input: Parameters<AccessTokensService['mint']>[0]) => {
        minted.push(input);
        return { token: 'token', expiresAt: new Date() };
      },
    } as unknown as AccessTokensService,
    { STORAGE_PUBLIC_URL: 'http://storage.test' } as Env,
  );
  return { service, minted };
}

const person: Actor = { userId: 'u-1', name: 'Priya Shah', email: 'priya@example.com', image: null, apiKey: null, activeWorkspaceId: workspaceId };

describe('storage tokens for runs', () => {
  it("names the run the API mints a run's token for", async () => {
    const { service, minted } = setup();
    await service.issue(person, workspaceId, opencode, { onlyRoots: ['root-1'], runId });
    expect(minted[0]).toMatchObject({ agent: opencode, runId });
  });

  it("names a run token's run for every token its MCP calls get", async () => {
    const { service, minted } = setup();
    const actor: Actor = {
      ...person,
      apiKey: { id: `run:${runId}`, name: 'OpenCode', workspaceId },
      run: { id: runId, agent: opencode, expiresAt: new Date() },
    };
    await service.issue(actor, workspaceId);
    await service.issue(actor, workspaceId, opencode, { onlyRoots: ['root-1'] });
    expect(minted.map((input) => [input.agent, input.runId])).toEqual([
      [opencode, runId],
      [opencode, runId],
    ]);
  });

  it('names no run for a person, an API key or an agent outside a run', async () => {
    const { service, minted } = setup();
    await service.issue(person, workspaceId);
    await service.issue({ ...person, apiKey: { id: 'key-1', name: 'Scripts', workspaceId } }, workspaceId);
    await service.issue(person, workspaceId, { id: 'claude-code', name: 'Claude Code' });
    expect(minted.map((input) => input.runId)).toEqual([null, null, null]);
  });
});
