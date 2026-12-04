import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { PluginDecisions } from '../../../approvals/services/plugin-decisions.service.js';
import type { Actor } from '../../../auth/lib/actor.js';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import type { McpApprovalsService } from '../../../mcp/services/mcp-approvals.service.js';
import type { RunStorageService } from '../../../runs/services/run-storage.service.js';
import type { RunStreamsService } from '../../../runs/services/run-streams.service.js';
import type { LedgerService } from '../../../spend/services/ledger.service.js';
import type { TasksService } from '../../../tasks/services/tasks.service.js';
import type { SuspensionGate } from '../../../workspaces/services/suspension-gate.service.js';
import type { WorkspaceAccessService } from '../../../workspaces/services/workspace-access.service.js';
import type { ConnectService } from '../connect.service.js';
import type { MailClientService } from '../mail-client.service.js';
import { type PluginCaller, PluginCallsService } from '../plugin-calls.service.js';
import type { PluginAccountsService } from '../plugin-accounts.service.js';

const WS = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const ACCOUNT = '9a8b7c6d-1111-4222-8333-944455556666';
const DATABASE = '6f1c3d20-1111-4222-8333-944455556666';
const WEB = 'https://app.acme.example';
const actor = { userId: 'u1', name: 'Alex Morgan', email: 'alex@acme.example', apiKey: { id: 'k1', name: 'Key', workspaceId: WS } } as Actor;

/** list_plugins over fakes: Alex's own mailbox, and a database in a team folder Alex can reach as an owner. */
function service() {
  const account = { id: ACCOUNT, workspace_id: WS, provider: 'imap', via: 'direct', owner_kind: 'person', owner_user_id: 'u1', owner_name: 'Alex Morgan', handle: 'hello@acme.example', status: 'connected' };
  const accounts = {
    personReach: async () => ({ workspaceId: WS, userId: 'u1', role: 'owner', teamIds: new Set(['team-1']), kind: 'chat', folder: null }),
    rows: async () => [account],
    entries: async () => new Map(),
    abilities: () => [],
  } as unknown as PluginAccountsService;
  const db = {
    query: async () => [{ id: DATABASE, name: 'Prod database', kind: 'postgres', root_id: 'root-1', team_id: 'team-1', status: 'connected' }],
  } as unknown as DataSource;
  return new PluginCallsService(
    db,
    { membership: async () => ({ role: 'owner' }) } as unknown as WorkspaceAccessService,
    accounts,
    {} as ConnectService,
    {} as MailClientService,
    {} as McpApprovalsService,
    {} as PluginDecisions,
    {} as LedgerService,
    {} as TasksService,
    {} as RunStreamsService,
    {} as RunStorageService,
    {} as SuspensionGate,
  );
}

const caller = (links?: PluginCaller['links']): PluginCaller => ({
  actor,
  workspaceId: WS,
  agent: { id: 'claude-code', name: 'Claude Code' },
  run: null,
  toolRule: async () => 'allowed',
  held: null,
  signal: new AbortController().signal,
  ...(links ? { links } : {}),
});

describe('list_plugins gives each account and database its page in the app (url)', () => {
  it("links an app account to its page in Settings › Plugins, a database to its page in Plugins", async () => {
    const listed = (await service().toolsetFor(caller(async () => workspaceLinks(WEB, 'acme'))).list({})) as { plugins: Array<{ kind: string; name: string; url?: string }> };
    expect(listed.plugins.map((plugin) => [plugin.kind, plugin.name, plugin.url])).toEqual([
      ['account', 'hello@acme.example', `${WEB}/w/acme/settings/plugins/accounts/hello-acme-example-9a8b7c6d111142228333944455556666`],
      ['database', 'Prod database', `${WEB}/w/acme/plugins/prod-database-6f1c3d20111142228333944455556666`],
    ]);
  });

  it('answers without url when the server has no links', async () => {
    const listed = (await service().toolsetFor(caller()).list({})) as { plugins: object[] };
    expect(listed.plugins).toHaveLength(2);
    for (const plugin of listed.plugins) expect(plugin).not.toHaveProperty('url');
  });
});
