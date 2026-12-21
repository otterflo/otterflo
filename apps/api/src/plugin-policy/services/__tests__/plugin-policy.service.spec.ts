import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { AgentFilesNotifier } from '../../../agent-files/services/agent-files-notifier.service.js';
import type { Actor } from '../../../auth/lib/actor.js';
import type { AppError } from '../../../common/lib/errors.js';
import type { WorkspaceAccessService } from '../../../workspaces/services/workspace-access.service.js';
import type { PolicyTools } from '../../lib/policy.js';
import { type PolicyKeySource, PluginPolicyService } from '../plugin-policy.service.js';

const WS = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const SERVER = 'mcp:9a8b7c6d-1111-4222-8333-944455556666';
const owner = { userId: 'u-owner', name: 'Alex Morgan', email: 'alex@acme.example' } as Actor;
const member = { userId: 'u-member', name: 'Sam Taylor', email: 'sam@acme.example' } as Actor;

/**
 * The service over an in-memory store of its two tables, and two key sources: the catalog's
 * (HubSpot and Notion connected) and a custom server's.
 */
function setup() {
  const settings = new Map<string, { mode: string; allow_local: boolean }>();
  const rows = new Map<string, { key: string; allowed: boolean; tools: PolicyTools }>();
  const query = async (sql: string, params: unknown[] = []): Promise<unknown[]> => {
    if (sql.includes('pg_advisory_xact_lock')) return [];
    if (sql.startsWith('SELECT "mode", "allow_local"')) return settings.has(params[0] as string) ? [settings.get(params[0] as string)] : [];
    if (sql.startsWith('SELECT "key", "allowed", "tools"') && sql.includes('"key" = $2')) return rows.has(params[1] as string) ? [rows.get(params[1] as string)] : [];
    if (sql.startsWith('SELECT "key", "allowed", "tools"')) return [...rows.values()];
    if (sql.startsWith('SELECT "key" FROM')) return [...rows.values()].map((row) => ({ key: row.key }));
    if (sql.startsWith('INSERT INTO "plugin_policies"') && sql.includes('unnest')) {
      for (const key of params[1] as string[]) if (!rows.has(key)) rows.set(key, { key, allowed: true, tools: {} });
      return [];
    }
    if (sql.startsWith('INSERT INTO "plugin_policies"')) {
      rows.set(params[1] as string, { key: params[1] as string, allowed: params[2] as boolean, tools: JSON.parse(params[3] as string) as PolicyTools });
      return [];
    }
    if (sql.startsWith('INSERT INTO "workspace_plugin_settings"')) {
      settings.set(params[0] as string, { mode: params[1] as string, allow_local: params[2] as boolean });
      return [];
    }
    throw new Error(`Unexpected query: ${sql}`);
  };
  const manager = { query } as unknown as EntityManager;
  const db = { query, manager, transaction: async (work: (tx: EntityManager) => Promise<unknown>) => work(manager) } as unknown as DataSource;
  const roleOf = (actor: Actor) => (actor.userId === member.userId ? 'member' : 'owner');
  const access = {
    membership: async (actor: Actor) => ({ role: roleOf(actor), workspace: { id: WS } }),
    requireAdmin: async (actor: Actor) => {
      if (roleOf(actor) === 'member') throw new Error('forbidden');
      return { role: 'owner', workspace: { id: WS } };
    },
  } as unknown as WorkspaceAccessService;
  const touched: string[] = [];
  const notifier = { touch: async (ws: string) => void touched.push(ws) } as unknown as AgentFilesNotifier;
  const service = new PluginPolicyService(db, access, notifier);
  const catalog: PolicyKeySource = {
    owns: (key) => !key.startsWith('mcp:'),
    inUse: async () => ['hubspot', 'notion'],
    apps: async (_ws, keys) => keys.map((key) => ({ key, name: key === 'hubspot' ? 'HubSpot' : key === 'notion' ? 'Notion' : 'Slack', kind: 'app', accounts: key === 'slack' ? 0 : 1, teams: ['General'] })),
    describe: async (_ws, key) =>
      ['hubspot', 'notion', 'slack'].includes(key)
        ? { name: key, kind: 'app', tools: [{ api: `${key}.write`, title: 'Write', takes: ['allowed', 'needs_approval', 'ask', 'off'] }, { api: `${key}.spend`, title: 'Spend', takes: ['ask', 'off'] }] }
        : null,
    requests: async () => [
      { id: 'r-slack', key: 'slack', provider: 'slack' },
      { id: 'r-hubspot', key: 'hubspot', provider: 'hubspot' },
    ],
    requestKey: async (_actor, _ws, id) => (id === 'r-slack' ? 'slack' : null),
  };
  const custom: PolicyKeySource = {
    owns: (key) => key.startsWith('mcp:'),
    inUse: async () => [SERVER],
    apps: async (_ws, keys) => keys.map((key) => ({ key, name: 'Acme tools', kind: 'custom', accounts: 1, teams: [] })),
    describe: async (_ws, key) => (key === SERVER ? { name: 'Acme tools', kind: 'custom', tools: null } : null),
  };
  service.register(catalog);
  service.register(custom);
  return { service, rows, settings, touched };
}

const refusal = async (promise: Promise<unknown>): Promise<AppError> => {
  try {
    await promise;
  } catch (error) {
    return error as AppError;
  }
  throw new Error('It did not refuse.');
};

describe('PluginPolicyService', () => {
  it('starts as any plugin, local servers allowed, every app allowed and nothing locked', async () => {
    const { service } = setup();
    expect(await service.mode(WS)).toBe('any');
    expect(await service.isAllowed(WS, 'hubspot')).toBe(true);
    expect(await service.isAllowed(WS, SERVER)).toBe(true);
    expect(await service.toolPolicy(WS, 'hubspot', 'hubspot.write')).toBeNull();
    expect(await service.apply(WS, 'hubspot', 'hubspot.write', 'allowed')).toEqual({ rule: 'allowed', policy: null });
    expect((await service.view(owner, WS)).allowLocal).toBe(true);
  });

  it('locks a tool for every account and holds another at least at a rule', async () => {
    const { service, touched } = setup();
    const row = await service.setApp(owner, WS, 'hubspot', { tools: { 'hubspot.write': { kind: 'floor', rule: 'ask' }, 'hubspot.spend': { kind: 'lock', rule: 'off' } } });
    expect(row).toMatchObject({ key: 'hubspot', name: 'HubSpot', allowed: true, locked: 1, floors: 1 });
    expect(await service.apply(WS, 'hubspot', 'hubspot.write', 'allowed')).toEqual({ rule: 'ask', policy: { kind: 'floor', rule: 'ask' } });
    expect((await service.apply(WS, 'hubspot', 'hubspot.write', 'off')).rule).toBe('off');
    expect((await service.apply(WS, 'hubspot', 'hubspot.spend', 'ask')).rule).toBe('off');
    expect(touched).toEqual([WS]);
    // A rule the tool's ability doesn't take, or a tool the app doesn't have, is refused.
    expect((await refusal(service.setApp(owner, WS, 'hubspot', { tools: { 'hubspot.spend': { kind: 'lock', rule: 'allowed' } } }))).details).toEqual({ field: 'tools' });
    expect((await refusal(service.setApp(owner, WS, 'hubspot', { tools: { 'hubspot.nope': { kind: 'lock', rule: 'off' } } }))).getStatus()).toBe(400);
    // Back to "Teams decide".
    expect(await service.setApp(owner, WS, 'hubspot', { tools: { 'hubspot.write': null } })).toMatchObject({ locked: 1, floors: 0 });
  });

  it('turns an app off: not allowed, until it is allowed again', async () => {
    const { service } = setup();
    expect(await service.setApp(owner, WS, 'notion', { allowed: false })).toMatchObject({ allowed: false });
    expect(await service.isAllowed(WS, 'notion')).toBe(false);
    expect(await service.isAllowed(WS, 'hubspot')).toBe(true);
    await service.setApp(owner, WS, 'notion', { allowed: true });
    expect(await service.isAllowed(WS, 'notion')).toBe(true);
  });

  it('switching to approved keeps every key in use allowed, an app turned off stays off, and others need approving', async () => {
    const { service } = setup();
    await service.setApp(owner, WS, 'notion', { allowed: false });
    const view = await service.setMode(owner, WS, { mode: 'approved' });
    expect(view.mode).toBe('approved');
    expect(view.apps.map((app) => [app.key, app.allowed])).toEqual([
      [SERVER, true],
      ['hubspot', true],
      ['notion', false],
    ]);
    expect(await service.isAllowed(WS, 'slack')).toBe(false);
    // Asked for: the request for an app that isn't allowed; HubSpot's is the Inbox's (it is allowed).
    expect(view.requests.map((request) => request.id)).toEqual(['r-slack']);
    // Tool rules alone never approve an app.
    expect(await service.setApp(owner, WS, 'slack', { tools: { 'slack.write': { kind: 'lock', rule: 'ask' } } })).toMatchObject({ allowed: false, locked: 1 });
    // Approving the request allows it, its tools kept.
    expect(await service.approveRequest(owner, WS, 'r-slack')).toMatchObject({ key: 'slack', allowed: true, locked: 1 });
    expect((await refusal(service.approveRequest(owner, WS, 'r-unknown'))).getStatus()).toBe(404);
    // Back to any: rows stay, and an app turned off is still off.
    await service.setMode(owner, WS, { mode: 'any' });
    expect(await service.isAllowed(WS, 'notion')).toBe(false);
    expect(await service.isAllowed(WS, 'github')).toBe(true);
  });

  it('switches local MCP servers off and on, alone', async () => {
    const { service } = setup();
    expect(await service.setMode(owner, WS, { allowLocal: false })).toMatchObject({ mode: 'any', allowLocal: false });
    expect((await service.view(member, WS)).allowLocal).toBe(false);
    expect((await refusal(service.setMode(owner, WS, {}))).getStatus()).toBe(400);
    expect((await refusal(service.setMode(owner, WS, { mode: 'some' }))).details).toEqual({ field: 'mode' });
  });

  it('shows members the mode and local servers only, and lets only owners and admins change it, signed in', async () => {
    const { service } = setup();
    await service.setApp(owner, WS, 'hubspot', { allowed: false });
    expect(await service.view(member, WS)).toEqual({ mode: 'any', allowLocal: true, apps: [], requests: [] });
    await expect(service.setApp(member, WS, 'hubspot', { allowed: true })).rejects.toThrow('forbidden');
    const agent = { ...owner, run: { id: 'run-1' } } as unknown as Actor;
    expect((await refusal(service.setApp(agent, WS, 'hubspot', { allowed: true }))).getStatus()).toBe(403);
  });

  it('is key-agnostic: a custom server is allowed, locked and refused like an app; unknown keys are not found', async () => {
    const { service } = setup();
    expect(await service.setApp(owner, WS, SERVER, { tools: { search: { kind: 'lock', rule: 'ask' } } })).toMatchObject({ kind: 'custom', name: 'Acme tools', locked: 1 });
    expect((await service.apply(WS, SERVER, 'search', 'allowed')).rule).toBe('ask');
    expect((await refusal(service.setApp(owner, WS, 'mcp:0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41', { allowed: false }))).getStatus()).toBe(404);
    expect((await refusal(service.setApp(owner, WS, 'Not a key', { allowed: false }))).getStatus()).toBe(404);
  });
});
