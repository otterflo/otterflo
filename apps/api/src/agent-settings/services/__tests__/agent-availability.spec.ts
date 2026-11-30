import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../../../config/lib/env.js';
import { unavailableReason } from '../agents.service.js';
import { AgentAvailabilityService, devVerifiedAgents } from '../agent-availability.service.js';

const base = {
  API_PUBLIC_URL: 'http://localhost:4302',
  WEB_URL: 'http://localhost:4301',
  DATABASE_URL: 'postgres://otterflo:otterflo@localhost:4332/otterflo',
  REDIS_URL: 'redis://localhost:4379',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  STORAGE_INTERNAL_URL: 'http://localhost:4303',
  STORAGE_PUBLIC_URL: 'http://localhost:4303',
  STORAGE_SERVICE_TOKEN: 'local-only-service-token',
};

/** A runner that has Codex's image and runs Docker sandboxes, as the Redis report says. */
const redis = () => {
  const until = String(Date.now() + 60_000);
  return { client: { hgetall: vi.fn(async () => ({ 'codex|w1': until, 'opencode|w1': until, 'sandbox:docker|w1': until })) } };
};

const availability = (env: Record<string, string>) => new AgentAvailabilityService(redis() as never, parseEnv({ ...base, ...env }));

describe('DEV_VERIFIED_AGENTS', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads a comma-separated list, unset by default', () => {
    expect(parseEnv(base).DEV_VERIFIED_AGENTS).toEqual([]);
    expect(parseEnv({ ...base, DEV_VERIFIED_AGENTS: ' codex , cursor' }).DEV_VERIFIED_AGENTS).toEqual(['codex', 'cursor']);
  });

  it('lets a runner that has Codex start it, in development', async () => {
    const service = availability({ NODE_ENV: 'development', DEV_VERIFIED_AGENTS: 'codex' });
    expect(service.devVerified).toEqual(['codex']);
    const codex = await service.find('codex');
    expect(codex).toMatchObject({ id: 'codex', verified: true, available: true });
    const listed = service.agentsFor({ harnesses: new Set(['codex']) }).find((agent) => agent.id === 'codex')!;
    expect(listed).toMatchObject({ verified: true, available: true });
    expect(unavailableReason(listed, { sandboxes: true })).toBeNull();
    // Only coding agents, and only while a runner has them: the rest are as the registry says.
    expect((await service.find('chatgpt'))?.available).toBe(false);
    expect(service.agentsFor({ harnesses: new Set() }).find((agent) => agent.id === 'codex')).toMatchObject({ verified: true, available: false });
  });

  it('has no effect in production, with a warning at boot', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = availability({ NODE_ENV: 'production', DEV_VERIFIED_AGENTS: 'codex' });
    expect(service.devVerified).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/DEV_VERIFIED_AGENTS is ignored in production/));
    const codex = await service.find('codex');
    expect(codex).toMatchObject({ id: 'codex', verified: false, available: false });
    const listed = service.agentsFor({ harnesses: new Set(['codex']) }).find((agent) => agent.id === 'codex')!;
    expect(listed).toMatchObject({ verified: false, available: false });
    expect(unavailableReason(listed, { sandboxes: true })).toBe('unverified');
    expect(devVerifiedAgents({ NODE_ENV: 'production', DEV_VERIFIED_AGENTS: ['codex'] })).toEqual([]);
  });

  it('changes nothing when unset', async () => {
    const service = availability({ NODE_ENV: 'development' });
    expect(service.devVerified).toEqual([]);
    expect(await service.find('codex')).toMatchObject({ verified: false, available: false });
    // Verified agents are on as before.
    expect(await service.find('opencode')).toMatchObject({ verified: true, available: true });
  });
});
