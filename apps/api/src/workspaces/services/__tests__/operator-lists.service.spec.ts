import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import { OperatorListsService } from '../operator-lists.service.js';

const LISTED = '0b9e2c1a-4f3d-4e6b-9a7c-1d2e3f4a5b6c';
const SQUATTED = '7c6b5a4f-3e2d-4c1b-8a9f-0e1d2c3b4a5f';

function service(env: Partial<Env>) {
  const slugs = { find: vi.fn(async () => [{ workspaceId: SQUATTED }]) };
  const lists = new OperatorListsService(slugs as never, { MACHINES: true, MACHINES_WORKSPACES: [], SANDBOX_EGRESS_WORKSPACES: [], ...env } as Env);
  return { lists, slugs };
}

describe('OperatorListsService', () => {
  afterEach(() => vi.restoreAllMocks());

  it('names workspaces by id or slug on a self-hosted server', async () => {
    const { lists } = service({ SANDBOX_EGRESS_WORKSPACES: [LISTED, 'acme'] });
    expect(await lists.egressFor(LISTED)).toBe(true);
    expect(await lists.egressFor(SQUATTED)).toBe(true);
  });

  it('takes ids only on hosted Otterflo, where anyone could take a slug', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { lists, slugs } = service({ OTTERFLO_CLOUD_SERVICE_TOKEN: 'service-token', MACHINES_WORKSPACES: [LISTED, 'acme'] });
    expect(await lists.machinesFor(LISTED)).toBe(true);
    expect(await lists.machinesFor(SQUATTED)).toBe(false);
    expect(slugs.find).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('hosted Otterflo takes ids only');
  });
});
