import { describe, expect, it } from 'vitest';
import { HOSTED_PERSON_SANDBOX_LIMIT, HOSTED_SANDBOX_LIMIT, holdsSandbox, personSandboxLimitOf, sandboxLimitOf } from '../run-holds.js';

describe('the sandbox limit per workspace', () => {
  it('is WORKSPACE_SANDBOX_LIMIT, 0 for none; unset, 2 on hosted Otterflo and none self-hosted', () => {
    expect(sandboxLimitOf({ WORKSPACE_SANDBOX_LIMIT: 5 })).toBe(5);
    expect(sandboxLimitOf({ WORKSPACE_SANDBOX_LIMIT: 0, OTTERFLO_CLOUD_SERVICE_TOKEN: 'hosted-service-token' })).toBeNull();
    expect(sandboxLimitOf({ OTTERFLO_CLOUD_SERVICE_TOKEN: 'hosted-service-token' })).toBe(HOSTED_SANDBOX_LIMIT);
    expect(HOSTED_SANDBOX_LIMIT).toBe(2);
    expect(sandboxLimitOf({})).toBeNull();
  });

  it('is PERSON_SANDBOX_LIMIT per person, across workspaces: 2 on hosted Otterflo when unset, none self-hosted', () => {
    expect(personSandboxLimitOf({ PERSON_SANDBOX_LIMIT: 4 })).toBe(4);
    expect(personSandboxLimitOf({ PERSON_SANDBOX_LIMIT: 0, OTTERFLO_CLOUD_SERVICE_TOKEN: 'hosted-service-token' })).toBeNull();
    expect(personSandboxLimitOf({ OTTERFLO_CLOUD_SERVICE_TOKEN: 'hosted-service-token' })).toBe(HOSTED_PERSON_SANDBOX_LIMIT);
    expect(HOSTED_PERSON_SANDBOX_LIMIT).toBe(2);
    expect(personSandboxLimitOf({})).toBeNull();
  });

  it("counts runs on this server's own runners, not a remote runner's or a cloud machine's", () => {
    expect(holdsSandbox({ runnerId: null, sandbox: { kind: 'docker' } })).toBe(true);
    expect(holdsSandbox({ runnerId: null, sandbox: { kind: 'hosted' } })).toBe(true);
    expect(holdsSandbox({ runnerId: null, sandbox: null })).toBe(true);
    expect(holdsSandbox({ runnerId: null, sandbox: { kind: 'machine', machineId: 'm' } })).toBe(false);
    expect(holdsSandbox({ runnerId: '6f1c3d20-0000-4000-8000-0000000000bb', sandbox: { kind: 'server' } })).toBe(false);
  });
});
