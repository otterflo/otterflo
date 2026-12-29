import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { PluginDecisions } from '../../../approvals/services/plugin-decisions.service.js';
import type { Actor } from '../../../auth/lib/actor.js';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import type { McpApprovalsService } from '../../../mcp/services/mcp-approvals.service.js';
import type { RunStorageService } from '../../../runs/services/run-storage.service.js';
import type { RunStreamsService } from '../../../runs/services/run-streams.service.js';
import type { RunsService } from '../../../runs/services/runs.service.js';
import type { LedgerService } from '../../../spend/services/ledger.service.js';
import type { TasksService } from '../../../tasks/services/tasks.service.js';
import type { SuspensionGate } from '../../../workspaces/services/suspension-gate.service.js';
import type { WorkspaceAccessService } from '../../../workspaces/services/workspace-access.service.js';
import type { ConnectService } from '../connect.service.js';
import type { MailClientService } from '../mail-client.service.js';
import { type PluginCaller, PluginCallsService } from '../plugin-calls.service.js';
import type { PluginAccountsService } from '../plugin-accounts.service.js';
import { PolicySnapshot } from '../../../plugin-policy/lib/policy.js';
import type { PluginPolicyService } from '../../../plugin-policy/services/plugin-policy.service.js';

/** The workspace's plugin policy, as it starts: any plugin, nothing locked. */
const openPolicy = { snapshot: async () => new PolicySnapshot('any', []), isAllowed: async () => true } as unknown as PluginPolicyService;

const WS = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const ACCOUNT = '9a8b7c6d-1111-4222-8333-944455556666';
const DATABASE = '6f1c3d20-1111-4222-8333-944455556666';
const WEB = 'https://app.acme.example';
const actor = { userId: 'u1', name: 'Alex Morgan', email: 'alex@acme.example', apiKey: { id: 'k1', name: 'Key', workspaceId: WS } } as Actor;

const SECOND = '9a8b7c6d-2222-4222-8333-944455556666';
const THIRD = '9a8b7c6d-3333-4222-8333-944455556666';
const mailbox = { id: ACCOUNT, workspace_id: WS, provider: 'imap', via: 'direct', owner_kind: 'person', owner_user_id: 'u1', owner_name: 'Alex Morgan', name: "Alex's Email", handle: 'hello@acme.example', status: 'connected' };

/** list_plugins over fakes: Alex's own mailbox (or the accounts given), and a database in a team folder Alex can reach as an owner. */
function service(rows: object[] = [mailbox]) {
  const accounts = {
    personReach: async () => ({ workspaceId: WS, userId: 'u1', role: 'owner', teamIds: new Set(['team-1']), kind: 'chat', folder: null }),
    rows: async () => rows,
    entries: async () => new Map(),
    abilities: () => [],
    apisOf: async () => [],
    ruleOf: () => 'allowed',
    ruleOfApi: () => 'allowed',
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
    openPolicy,
    {} as RunsService,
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
  it("links an app account to its page in Plugins, a database to its page in Plugins", async () => {
    const listed = (await service().toolsetFor(caller(async () => workspaceLinks(WEB, 'acme'))).list({})) as { plugins: Array<{ kind: string; name: string; url?: string }> };
    expect(listed.plugins.map((plugin) => [plugin.kind, plugin.name, plugin.url])).toEqual([
      ['account', "Alex's Email", `${WEB}/w/acme/plugins/accounts/hello-acme-example-9a8b7c6d111142228333944455556666`],
      ['database', 'Prod database', `${WEB}/w/acme/plugins/prod-database-6f1c3d20111142228333944455556666`],
    ]);
  });

  it('answers without url when the server has no links', async () => {
    const listed = (await service().toolsetFor(caller()).list({})) as { plugins: object[] };
    expect(listed.plugins).toHaveLength(2);
    for (const plugin of listed.plugins) expect(plugin).not.toHaveProperty('url');
  });
});

describe('agents find an account by its name (contracts/plugins.md, "Agent tools")', () => {
  // Alex's own, so the run reaches each without team entries.
  const workspace = (id: string, name: string, handle: string) => ({ ...mailbox, id, provider: 'linkedin', via: 'cloud', name, handle });
  const linkedins = [workspace(ACCOUNT, 'Acme LinkedIn', '@acme'), workspace(SECOND, "Sam's LinkedIn", '@sam'), workspace(THIRD, 'Acme careers', '@sam-taylor')];

  it('list_plugins gives each account its name first, then provider, handle and whose', async () => {
    const listed = (await service().toolsetFor(caller()).list({ kind: 'account' })) as { plugins: Array<Record<string, unknown>> };
    expect(Object.keys(listed.plugins[0]!).slice(0, 5)).toEqual(['name', 'provider', 'providerName', 'handle', 'owner']);
    expect(listed.plugins[0]).toMatchObject({ name: "Alex's Email", provider: 'imap', handle: 'hello@acme.example', owner: 'you', id: ACCOUNT });
  });

  it('picks the account a plugin argument names: its name in any case, then its handle, then its id', async () => {
    const tools = service(linkedins).toolsetFor(caller());
    await expect(tools.find({ plugin: "sam's linkedin" })).resolves.toEqual({ apis: [], notConnected: [] });
    await expect(tools.find({ plugin: '  ACME LinkedIn ' })).resolves.toEqual({ apis: [], notConnected: [] });
    await expect(tools.find({ plugin: '@sam-taylor' })).resolves.toEqual({ apis: [], notConnected: [] });
    await expect(tools.find({ plugin: SECOND })).resolves.toEqual({ apis: [], notConnected: [] });
  });

  it('a name wins over another account whose handle reads the same', async () => {
    const rows = [workspace(ACCOUNT, 'sam', '@acme'), workspace(SECOND, 'Acme LinkedIn', '@sam')];
    const accounts = { apisOf: async (account: { id: string }) => [{ api: `linkedin.${account.id === ACCOUNT ? 'first' : 'second'}`, title: 'Posts', summary: 'Posts', provider: 'linkedin', ability: 'read', writes: 'never' }] };
    const svc = service(rows);
    Object.assign((svc as unknown as { accounts: object }).accounts, accounts);
    const found = (await svc.toolsetFor(caller()).find({ plugin: 'SAM' })) as { apis: Array<{ api: string; plugins: string[] }> };
    expect(found.apis.map((api) => [api.api, api.plugins])).toEqual([['linkedin.first', [ACCOUNT]]]);
  });

  it('a name that matches none says which names the run can use', async () => {
    const tools = service(linkedins).toolsetFor(caller());
    await expect(tools.find({ plugin: 'Dana’s LinkedIn' })).rejects.toThrow(
      'No account named Dana’s LinkedIn this run can use. Use plugin with one of: "Acme LinkedIn", "Sam\'s LinkedIn", "Acme careers".',
    );
  });

  it('without plugin, more than one account of a provider asks for one of their names', async () => {
    const svc = service(linkedins);
    const post = { api: 'linkedin.posts.create', title: 'Create a post', summary: 'Posts', provider: 'linkedin', ability: 'post', writes: 'always' };
    Object.assign((svc as unknown as { accounts: object }).accounts, { apisOf: async () => [post] });
    const tools = svc.toolsetFor(caller());
    await expect(tools.run({ api: 'linkedin.posts.create', input: { text: 'Hi' } })).rejects.toThrow('Use plugin with one of: "Acme LinkedIn", "Sam\'s LinkedIn", "Acme careers".');
  });
});

describe('Needs approval as the caller’s mode applies it (contracts/plugins.md, "Rules")', () => {
  const withSend = () => {
    const svc = service();
    Object.assign((svc as unknown as { accounts: object }).accounts, { abilities: () => [{ id: 'send', label: 'Send email and replies', rule: 'needs_approval' }] });
    return svc;
  };
  const sendRule = async (strict: boolean | undefined) => {
    const listed = (await withSend()
      .toolsetFor({ ...caller(), ...(strict === undefined ? {} : { strict: async () => strict }) })
      .list({ kind: 'account' })) as { plugins: Array<{ abilities: Array<{ id: string; rule: string }> }> };
    return listed.plugins[0]!.abilities.find((ability) => ability.id === 'send')!.rule;
  };

  it('list_plugins says Allowed in Auto, and for a key with no mode', async () => {
    expect(await sendRule(false)).toBe('allowed');
    expect(await sendRule(undefined)).toBe('allowed');
  });

  it('list_plugins says Ask in the modes where changes ask', async () => {
    expect(await sendRule(true)).toBe('ask');
  });
});
