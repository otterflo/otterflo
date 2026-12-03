import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { StorageTokenHooks } from '../storage-token-hooks.js';

const alex = { userId: 'u-alex', name: 'Alex Morgan', email: 'alex@acme.example', image: null, apiKey: null, activeWorkspaceId: null } as Actor;

describe("work after a session's storage token", () => {
  it('runs after the answer, never in it, and a failure is logged, not thrown', async () => {
    const hooks = new StorageTokenHooks();
    const seen: string[] = [];
    hooks.add(async (actor, workspaceId) => {
      seen.push(`${actor.userId}@${workspaceId}`);
    });
    hooks.add(async () => {
      throw new Error('storage is down');
    });
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    expect(() => hooks.sessionToken(alex, 'ws-1')).not.toThrow();
    // Nothing ran yet: the token's answer goes first.
    expect(seen).toEqual([]);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(seen).toEqual(['u-alex@ws-1']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('storage is down'));
    warn.mockRestore();
  });
});
