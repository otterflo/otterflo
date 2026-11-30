// SecretsService with fakes for the database: values go in sealed and never come back out.
import { describe, expect, it } from 'vitest';
import type { DataSource, Repository } from 'typeorm';
import type { AgentFilesNotifier } from '../../../agent-files/services/agent-files-notifier.service.js';
import type { Actor } from '../../../auth/lib/actor.js';
import type { Env } from '../../../config/lib/env.js';
import type { WorkspaceAccessService } from '../../../workspaces/services/workspace-access.service.js';
import type { Secret } from '../../entities/secret.entity.js';
import { Keyring } from '../../../encryption/lib/keyring.js';
import { deriveSecretKek, openSecretValue } from '../../lib/secret-crypto.js';
import { SecretsService } from '../secrets.service.js';

const WORKSPACE = '5e1d2c3b-4a59-4687-9a0b-1c2d3e4f5a6b';
const ALEX = '9a8b7c6d-1111-4222-8333-944455556666';
const AUTH_SECRET = 'local-only-better-auth-secret-for-tests';
const VALUE = 'sk_test_51AcmeExample0123456789';

const alex: Actor = { userId: ALEX, name: 'Alex Morgan', email: 'alex@acme.example', image: null, apiKey: null, activeWorkspaceId: WORKSPACE };

/** One `secrets` table in memory, read back the way the service's query reads it. */
function setup(role: 'owner' | 'member' = 'owner') {
  const stored: Array<Partial<Secret>> = [];
  const db = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM "secrets" s')) {
        const ids = params[1] as string[] | undefined;
        return stored
          .filter((row) => !ids || ids.includes(row.id!))
          .map((row) => ({
            id: row.id,
            workspace_id: row.workspaceId,
            name: row.name,
            scope_kind: row.scopeKind,
            team_id: row.teamId,
            subpath: row.subpath,
            mount_id: row.mountId,
            repo: row.repo,
            uses: row.uses,
            routine_ids: row.routineIds,
            value_sealed: row.valueSealed,
            created_by: row.createdBy,
            created_by_name: 'Alex Morgan',
            updated_by: row.updatedBy,
            updated_by_name: 'Alex Morgan',
            created_at: new Date('2026-11-26T10:00:00Z'),
            updated_at: new Date('2026-11-26T10:00:00Z'),
            last_used_at: null,
          }));
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  } as unknown as DataSource;
  const secrets = {
    insert: async (row: Partial<Secret>) => {
      stored.push(row);
    },
  } as unknown as Repository<Secret>;
  const access = {
    membership: async () => ({ role }),
    requireAdmin: async () => {
      if (role === 'member') throw new Error('Only owners and admins can add secrets.');
      return { role };
    },
  } as unknown as WorkspaceAccessService;
  // Who a secret's change touches: everyone's generated AGENTS.md names the secrets (contracts/agents-anywhere.md).
  const touches: unknown[][] = [];
  const agentFiles = { touch: async (...args: unknown[]) => void touches.push(args) } as unknown as AgentFilesNotifier;
  const service = new SecretsService(db, secrets, access, { BETTER_AUTH_SECRET: AUTH_SECRET } as Env, new Keyring([], AUTH_SECRET), agentFiles);
  return { service, stored, touches };
}

describe('SecretsService', () => {
  it('seals the value it saves, and returns the secret without it', async () => {
    const { service, stored, touches } = setup();
    const created = await service.create(alex, WORKSPACE, {
      name: 'STRIPE_SECRET_KEY',
      value: `${VALUE}\n`,
      scope: { kind: 'workspace' },
      uses: ['fixing_failed_checks', 'tasks_that_change_it'],
    });
    expect(created).toMatchObject({
      name: 'STRIPE_SECRET_KEY',
      scope: { kind: 'workspace', path: null },
      uses: ['tasks_that_change_it', 'fixing_failed_checks'],
      routines: null,
      createdBy: { userId: ALEX, name: 'Alex Morgan' },
      updatedBy: { userId: ALEX, name: 'Alex Morgan' },
      lastUsedAt: null,
    });
    // Neither the value nor its sealed form leaves the service.
    const sent = JSON.stringify([created, await service.list(alex, WORKSPACE)]);
    expect(sent).not.toContain(VALUE);
    expect(sent).not.toContain(stored[0]!.valueSealed!);
    expect(Object.keys(created)).not.toContain('value');
    expect(Object.keys(created)).not.toContain('valueSealed');
    // At rest it is sealed for its own row, without the line break the paste left.
    expect(stored[0]!.valueSealed).not.toContain(VALUE);
    expect(openSecretValue(stored[0]!.valueSealed!, deriveSecretKek(AUTH_SECRET), stored[0]!.id!)).toBe(VALUE);
    expect(stored[0]!.scopeKey).toBe('workspace');
    expect(touches).toEqual([[WORKSPACE, 'everyone', 'secret_added']]);
  });

  it('opens a row for a run, and says null for a value sealed with another secret', async () => {
    const { service, stored } = setup();
    await service.create(alex, WORKSPACE, { name: 'SENDGRID_API_KEY', value: VALUE, scope: { kind: 'workspace' }, uses: ['chats'] });
    const [row] = await service.rows(WORKSPACE);
    expect(service.open(row!)).toBe(VALUE);
    const other = new SecretsService({} as DataSource, {} as Repository<Secret>, {} as WorkspaceAccessService, { BETTER_AUTH_SECRET: 'another-secret' } as Env, new Keyring([], 'another-secret'), {} as AgentFilesNotifier);
    expect(other.open({ id: stored[0]!.id!, valueSealed: stored[0]!.valueSealed! })).toBeNull();
  });

  it('refuses names, values and uses the rules refuse, before anything is stored', async () => {
    const { service, stored, touches } = setup();
    const base = { name: 'STRIPE_SECRET_KEY', value: VALUE, scope: { kind: 'workspace' as const }, uses: ['chats' as const] };
    await expect(service.create(alex, WORKSPACE, { ...base, name: 'stripe-key' })).rejects.toMatchObject({ status: 400, code: 'invalid' });
    await expect(service.create(alex, WORKSPACE, { ...base, name: 'ANTHROPIC_API_KEY' })).rejects.toMatchObject({ status: 400 });
    await expect(service.create(alex, WORKSPACE, { ...base, value: 'short' })).rejects.toMatchObject({ status: 400 });
    await expect(service.create(alex, WORKSPACE, { ...base, uses: [] })).rejects.toMatchObject({ status: 400 });
    expect(stored).toEqual([]);
    expect(touches).toEqual([]);
  });

  it('lets only owners and admins add one', async () => {
    const { service, stored } = setup('member');
    await expect(service.create(alex, WORKSPACE, { name: 'STRIPE_SECRET_KEY', value: VALUE, scope: { kind: 'workspace' }, uses: ['chats'] })).rejects.toThrow(
      /Only owners and admins/,
    );
    expect(stored).toEqual([]);
  });
});
