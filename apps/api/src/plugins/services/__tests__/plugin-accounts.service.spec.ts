import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { AgentFilesNotifier } from '../../../agent-files/services/agent-files-notifier.service.js';
import type { Actor } from '../../../auth/lib/actor.js';
import { AppError } from '../../../common/lib/errors.js';
import type { WorkspaceAccessService } from '../../../workspaces/services/workspace-access.service.js';
import type { ConnectService } from '../connect.service.js';
import { PluginAccountsService } from '../plugin-accounts.service.js';
import { PolicySnapshot } from '../../../plugin-policy/lib/policy.js';
import type { PluginPolicyService } from '../../../plugin-policy/services/plugin-policy.service.js';

/** The workspace's plugin policy, as it starts: any plugin, nothing locked. */
const openPolicy = { snapshot: async () => new PolicySnapshot('any', []), isAllowed: async () => true } as unknown as PluginPolicyService;

const WS = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const SAMS = '9a8b7c6d-1111-4222-8333-944455556666';
const ACMES = '9a8b7c6d-2222-4222-8333-944455556666';
const SAM = '5d1f0c8e-1111-4222-8333-944455556666';
const DANA = '5d1f0c8e-2222-4222-8333-944455556666';

interface Row {
  id: string;
  workspace_id: string;
  provider: string;
  owner_kind: 'workspace' | 'person';
  owner_user_id: string | null;
  name: string;
  handle: string;
}

const actor = (userId: string) => ({ userId, name: 'Someone', email: 'someone@acme.example' }) as Actor;

/** The service over an in-memory table of accounts, a workspace "Acme", Sam Taylor and Dana Brooks. */
function setup(role: 'owner' | 'admin' | 'member' = 'owner') {
  const accounts: Row[] = [
    { id: SAMS, workspace_id: WS, provider: 'linkedin', owner_kind: 'person', owner_user_id: SAM, name: "Sam's LinkedIn", handle: '@sam' },
    { id: ACMES, workspace_id: WS, provider: 'linkedin', owner_kind: 'workspace', owner_user_id: null, name: 'Acme LinkedIn', handle: '@acme' },
  ];
  const updates: unknown[][] = [];
  const query = async (sql: string, params: unknown[] = []): Promise<unknown[]> => {
    if (sql.includes('FROM "users" WHERE "id"')) return [{ [SAM]: { name: 'Sam Taylor', email: 'sam@acme.example' }, [DANA]: { name: 'Dana Brooks', email: 'dana@acme.example' } }[params[0] as string]].filter(Boolean);
    if (sql.includes('FROM "workspaces" WHERE "id"')) return [{ name: 'Acme' }];
    if (sql.startsWith('SELECT "name" FROM "plugin_accounts"')) {
      return accounts.filter((row) => row.workspace_id === params[0] && row.provider === params[1] && row.id !== params[2]).map((row) => ({ name: row.name }));
    }
    if (sql.includes('FROM "plugin_accounts" a LEFT JOIN')) {
      const row = accounts.find((candidate) => candidate.id === params[0]);
      return row ? [{ ...row, owner_name: row.owner_user_id === SAM ? 'Sam Taylor' : null, created_by: null, created_by_name: null, status: 'connected', rules: {}, via: 'cloud', created_at: new Date(), connected_at: new Date(), last_used_at: null }] : [];
    }
    if (sql.includes('FROM "teams" t WHERE t."workspace_id"')) return [{ id: 'general' }];
    if (sql.includes('FROM "plugin_account_access" x')) return params[0] && (params[0] as string[]).includes(ACMES) ? [{ account_id: ACMES, team_id: 'general', name: 'General', root_id: 'root', is_general: true, subpath: null }] : [];
    if (sql.startsWith('UPDATE "plugin_accounts" SET "name"')) {
      updates.push(params);
      const row = accounts.find((candidate) => candidate.id === params[0])!;
      if (params[3] !== null) row.name = params[3] as string;
      return [];
    }
    return [];
  };
  const manager = { query } as unknown as EntityManager;
  const db = { query, manager, transaction: async (work: (tx: EntityManager) => Promise<unknown>) => work(manager) } as unknown as DataSource;
  const service = new PluginAccountsService(
    db,
    { membership: async () => ({ role, workspace: { id: WS } }) } as unknown as WorkspaceAccessService,
    { block: async () => 'not_linked' } as unknown as ConnectService,
    { touch: async () => undefined } as unknown as AgentFilesNotifier,
    openPolicy,
  );
  // The rest of the view (routines, APIs) is not about names.
  Object.assign(service, { routinesUsing: async () => [] });
  return { service, manager, accounts, updates };
}

const error = async (promise: Promise<unknown>): Promise<AppError> => {
  try {
    await promise;
  } catch (thrown) {
    expect(thrown).toBeInstanceOf(AppError);
    return thrown as AppError;
  }
  throw new Error('it did not fail');
};

describe('the name a new account gets (contracts/plugins.md, "Account names")', () => {
  it("is \"<first name>'s <provider>\" for someone's own and \"<workspace> <provider>\" for the workspace's", async () => {
    const { service, manager } = setup();
    expect(await service.defaultName(manager, { workspaceId: WS, provider: 'notion', ownerKind: 'person', ownerUserId: DANA, handle: 'dana@acme.example' })).toBe("Dana's Notion");
    expect(await service.defaultName(manager, { workspaceId: WS, provider: 'notion', ownerKind: 'workspace', ownerUserId: null, handle: 'Acme' })).toBe('Acme Notion');
  });

  it('adds the handle when another account of the provider here has it, in any case', async () => {
    const { service, manager, accounts } = setup();
    expect(await service.defaultName(manager, { workspaceId: WS, provider: 'linkedin', ownerKind: 'person', ownerUserId: SAM, handle: '@sam-taylor' })).toBe("Sam's LinkedIn (@sam-taylor)");
    accounts[1]!.name = 'ACME LINKEDIN';
    expect(await service.defaultName(manager, { workspaceId: WS, provider: 'linkedin', ownerKind: 'workspace', ownerUserId: null, handle: '@acme-careers' })).toBe('Acme LinkedIn (@acme-careers)');
  });

  it("starts the connect dialog's field with it, saying when it is taken", async () => {
    const { service } = setup();
    expect(await service.suggestName(actor(DANA), WS, { provider: 'linkedin', owner: 'me' })).toEqual({ name: "Dana's LinkedIn", taken: false });
    expect(await service.suggestName(actor(SAM), WS, { provider: 'linkedin', owner: 'me' })).toEqual({ name: "Sam's LinkedIn", taken: true });
    expect(await service.suggestName(actor(SAM), WS, { provider: 'linkedin', owner: 'workspace' })).toEqual({ name: 'Acme LinkedIn', taken: true });
    expect((await error(service.suggestName(actor(SAM), WS, { provider: 'linkedin', owner: 'team' }))).getStatus()).toBe(400);
  });
});

describe('renaming an account (PATCH name)', () => {
  it('saves a new name for who manages it, and answers the account with it', async () => {
    const { service } = setup('admin');
    const view = await service.update(actor(DANA), ACMES, { name: '  Acme   careers ' });
    expect(view).toMatchObject({ id: ACMES, name: 'Acme careers', handle: '@acme' });
  });

  it("lets its person rename their own, and only them", async () => {
    const { service } = setup('member');
    expect(await service.update(actor(SAM), SAMS, { name: 'Sam at work' })).toMatchObject({ name: 'Sam at work' });
    const refused = await error(setup('owner').service.update(actor(DANA), SAMS, { name: 'Not yours' }));
    expect(refused.getStatus()).toBe(404);
  });

  it("refuses a member renaming the workspace's account, as for its rules", async () => {
    const { service, updates } = setup('member');
    const refused = await error(service.update(actor(DANA), ACMES, { name: 'Mine now' }));
    expect(refused.getStatus()).toBe(403);
    expect(refused.message).toBe('Only owners and admins can change the workspace’s accounts.');
    expect(updates).toEqual([]);
  });

  it('answers 409 for a name another account of the provider has, in any case', async () => {
    const { service, updates } = setup('owner');
    const taken = await error(service.update(actor(DANA), ACMES, { name: "sam's LINKEDIN" }));
    expect(taken.getStatus()).toBe(409);
    expect(taken.message).toBe('Another LinkedIn account here is already called “sam\'s LINKEDIN”. Pick another name.');
    expect(taken.details).toMatchObject({ field: 'name', reason: 'name_taken' });
    expect(updates).toEqual([]);
  });

  it('keeps its own name in another case, and refuses a name that breaks the rules', async () => {
    const { service } = setup('owner');
    expect(await service.update(actor(DANA), ACMES, { name: 'ACME LinkedIn' })).toMatchObject({ name: 'ACME LinkedIn' });
    expect((await error(service.update(actor(DANA), ACMES, { name: '' }))).details).toEqual({ field: 'name' });
    expect((await error(service.update(actor(DANA), ACMES, { name: 'x'.repeat(61) }))).getStatus()).toBe(400);
  });
});

describe('a rule for one tool (contracts/plugins.md, "Rules")', () => {
  const service = new PluginAccountsService({} as DataSource, {} as WorkspaceAccessService, {} as ConnectService, {} as AgentFilesNotifier, openPolicy);

  it('wins over its ability’s rule; any other tool of the ability keeps the ability’s', () => {
    const account = { rules: { change: 'needs_approval' }, api_rules: { 'hubspot.deals.update': 'ask' } };
    expect(service.ruleOfApi(account, 'hubspot.deals.update', 'change')).toBe('ask');
    expect(service.ruleOfApi(account, 'hubspot.contacts.update', 'change')).toBe('needs_approval');
  });

  it('is left out when its ability can’t take it: spend never runs on its own', () => {
    const account = { rules: {}, api_rules: { 'google-ads.budget.update': 'allowed' } };
    expect(service.ruleOfApi(account, 'google-ads.budget.update', 'spend')).toBe('ask');
  });

  it('follows its ability, and the strict modes’ defaults, when none is set', () => {
    const account = { rules: {}, api_rules: {} };
    expect(service.ruleOfApi(account, 'imap.draft', 'draft')).toBe('allowed');
    expect(service.ruleOfApi(account, 'imap.draft', 'draft', true)).toBe('ask');
  });
});
