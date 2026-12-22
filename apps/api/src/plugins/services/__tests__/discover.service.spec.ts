import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { WorkspaceAccessService } from '../../../workspaces/services/workspace-access.service.js';
import type { ConnectService } from '../connect.service.js';
import { DiscoverService } from '../discover.service.js';
import type { PluginView } from '../plugin-accounts.service.js';
import type { PluginRequestsService } from '../plugin-requests.service.js';
import type { PluginsListService } from '../plugins-list.service.js';
import { PolicySnapshot } from '../../../plugin-policy/lib/policy.js';
import type { PluginPolicyService } from '../../../plugin-policy/services/plugin-policy.service.js';

/** The workspace's plugin policy, as it starts: any plugin, nothing locked. */
const openPolicy = { snapshot: async () => new PolicySnapshot('any', []), isAllowed: async () => true } as unknown as PluginPolicyService;

const WS = '5d1c0000-0000-4000-8000-000000000001';
const STUDIO = '5d1c0000-0000-4000-8000-0000000000t1';
const ALEX = '5d1c0000-0000-4000-8000-0000000000a1';
const ACTOR = { userId: ALEX } as Actor;

/** A workspace account of HubSpot or Hootsuite, used by Studio. */
const account = (id: string, provider: string, name: string, status: PluginView['status']): PluginView => ({
  kind: 'account',
  id,
  provider,
  providerName: provider === 'hubspot' ? 'HubSpot' : 'Hootsuite',
  group: 'more',
  name,
  handle: 'acme.example',
  owner: { kind: 'workspace' },
  usedBy: [{ teamId: STUDIO, name: 'Studio', folder: null }],
  status,
  statusMessage: null,
  rules: { reads: 'allowed', changes: null, readOnly: false },
  detail: { accountKind: null },
  via: 'cloud',
  createdBy: { userId: ALEX, name: 'Alex Morgan' },
  createdAt: new Date().toISOString(),
  lastUsedAt: null,
});

/** Discover over fakes: the umbrella list answers `plugins`, the database no calls and one team folder. */
function discover(plugins: PluginView[]) {
  const access = { membership: async () => ({ workspace: { id: WS }, role: 'owner' }) } as unknown as WorkspaceAccessService;
  const list = { list: async () => ({ plugins }) } as unknown as PluginsListService;
  const db = { query: async (sql: string) => (sql.includes('FROM "teams" WHERE') ? [{ id: STUDIO, is_general: false }] : []) } as unknown as DataSource;
  return new DiscoverService(db, access, list, {} as PluginRequestsService, {} as ConnectService, openPolicy);
}

describe('the Connected tab', () => {
  it('leaves out a disconnected shared account, and keeps the one connected again', async () => {
    const { rows } = await discover([
      account('old-hubspot', 'hubspot', 'Acme Studio (demo) HubSpot', 'disconnected'),
      account('new-hubspot', 'hubspot', 'Acme HubSpot', 'connected'),
      account('old-hootsuite', 'hootsuite', 'Acme Studio (demo) Hootsuite', 'disconnected'),
    ]).connected(ACTOR, WS);
    expect(rows.map((row) => row.accountIds)).toEqual([['new-hubspot']]);
    expect(rows[0]).toMatchObject({ provider: 'hubspot', who: { mode: 'shared', account: { accountId: 'new-hubspot', name: 'Acme HubSpot' } }, status: 'connected' });
  });

  it('keeps a shared account that needs reconnecting, as needing attention', async () => {
    const { rows } = await discover([account('hubspot-1', 'hubspot', 'Acme HubSpot', 'needs_reconnect')]).connected(ACTOR, WS);
    expect(rows).toEqual([expect.objectContaining({ provider: 'hubspot', accountIds: ['hubspot-1'], status: 'needs_attention' })]);
  });

  it('is empty when every account was disconnected', async () => {
    expect((await discover([account('old-hubspot', 'hubspot', 'Acme Studio (demo) HubSpot', 'disconnected')]).connected(ACTOR, WS)).rows).toEqual([]);
  });
});
