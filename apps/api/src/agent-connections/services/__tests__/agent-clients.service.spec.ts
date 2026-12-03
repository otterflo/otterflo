import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { AppError } from '../../../common/lib/errors.js';
import { AgentClientsService } from '../agent-clients.service.js';

const API = 'https://api.acme.example';
const WS = '0b9c2f4e-1111-4a5b-9c3d-acacacacacac';
const CONNECTION = '7d1e0c55-2222-4b6c-8d4e-bdbdbdbdbdbd';

const alex = (extra: Partial<Actor> = {}): Actor => ({
  userId: 'user-alex',
  name: 'Alex Morgan',
  email: 'alex@acme.example',
  image: null,
  apiKey: null,
  activeWorkspaceId: null,
  desktop: { device: "Alex's Mac" },
  ...extra,
});

const clientRow = { client_id: 'client-1', agent: 'claude-code', device: "Alex's Mac", redirect_uris: [], signed_in: false };

/** The service with its database, Better Auth and Redis played by fakes. */
function setup(options: { client?: typeof clientRow | null; count?: number; connectionAgent?: string | null } = {}) {
  const txQueries: Array<{ sql: string; params: unknown[] }> = [];
  const tx = {
    query: vi.fn(async (sql: string, params: unknown[]) => {
      txQueries.push({ sql, params });
      if (!sql.includes('INSERT INTO "agent_connections"')) return [];
      return [{ id: CONNECTION, agent: options.connectionAgent === undefined ? 'claude-code' : options.connectionAgent }];
    }),
  };
  const dataSource = {
    query: vi.fn(async () => (options.client === null ? [] : [options.client ?? clientRow])),
    transaction: vi.fn(async (work: (manager: typeof tx) => Promise<unknown>) => work(tx)),
  };
  const signJWT = vi.fn(async (_input: { body: { payload: Record<string, unknown> } }) => ({ token: 'signed.jwt.token' }));
  const multi = { incr: vi.fn(() => multi), expire: vi.fn(() => multi), exec: vi.fn(async () => [[null, options.count ?? 1]]) };
  const redis = { client: { multi: vi.fn(() => multi) } };
  const access = { membership: vi.fn(async () => ({ workspace: { id: WS, name: 'Acme' }, role: 'member' })) };
  const service = new AgentClientsService(dataSource as never, { api: { signJWT } } as never, { API_PUBLIC_URL: API } as never, access as never, redis as never);
  return { service, dataSource, txQueries, signJWT, access };
}

const statusOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  return error instanceof AppError ? error.getStatus() : error;
};

describe('AgentClientsService.token', () => {
  it('makes or reuses the connection, records the consent once, and signs the OAuth claims', async () => {
    const { service, txQueries, signJWT } = setup();
    const before = Math.floor(Date.now() / 1000);
    const answer = await service.token(alex(), WS, 'client-1');

    expect(answer.accessToken).toBe('signed.jwt.token');
    const payload = signJWT.mock.calls[0]![0].body.payload;
    expect(payload).toMatchObject({
      iss: `${API}/api/auth`,
      sub: 'user-alex',
      aud: `${API}/mcp/w/${WS}`,
      azp: 'client-1',
      scope: 'workspace',
      ofc: CONNECTION,
      ws: WS,
      agent: 'claude-code',
    });
    expect(payload.exp).toBe((payload.iat as number) + 600);
    expect(payload.iat).toBeGreaterThanOrEqual(before);
    expect(answer.expiresAt).toBe(payload.exp);

    const [connection, consent] = txQueries;
    expect(connection!.sql).toMatch(/ON CONFLICT \("user_id", "workspace_id", "client_id"\) DO UPDATE SET "client_kind" = "agent_connections"\."client_kind"/);
    expect(connection!.sql).not.toMatch(/pending_/);
    expect(connection!.params).toEqual([WS, 'user-alex', 'client-1', 'claude-code', 'Claude Code', "Alex's Mac"]);
    expect(consent!.sql).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM "oauth_consents" WHERE "reference_id" = \$3\)/);
    expect(consent!.params).toEqual(['client-1', 'user-alex', CONNECTION, JSON.stringify([`${API}/mcp/w/${WS}`]), JSON.stringify(['workspace'])]);
  });

  it("names the agent an earlier sign-in's connection has", async () => {
    const { service, signJWT } = setup({ connectionAgent: 'github-copilot' });
    await service.token(alex(), WS, 'client-1');
    expect(signJWT.mock.calls[0]![0].body.payload.agent).toBe('github-copilot');
  });

  it('answers only the Otterflo app’s desktop session', async () => {
    const { service, access } = setup();
    expect(await statusOf(service.token(alex({ desktop: null }), WS, 'client-1'))).toBe(403);
    expect(await statusOf(service.token(alex({ apiKey: { id: 'k', name: 'Scripts', workspaceId: WS } as never }), WS, 'client-1'))).toBe(403);
    expect(access.membership).not.toHaveBeenCalled();
  });

  it('answers 404 for a client that is not the caller’s here', async () => {
    const { service, signJWT, dataSource } = setup({ client: null });
    expect(await statusOf(service.token(alex(), WS, 'client-1'))).toBe(404);
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(signJWT).not.toHaveBeenCalled();
  });

  it('takes 60 a minute per client, then answers 429', async () => {
    expect((await setup({ count: 60 }).service.token(alex(), WS, 'client-1')).accessToken).toBe('signed.jwt.token');
    const { service, signJWT, dataSource } = setup({ count: 61 });
    expect(await statusOf(service.token(alex(), WS, 'client-1'))).toBe(429);
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(signJWT).not.toHaveBeenCalled();
  });
});
