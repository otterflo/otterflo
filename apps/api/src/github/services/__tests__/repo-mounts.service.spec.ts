import { describe, expect, it } from 'vitest';
import { mountStatus } from '../repo-mounts.service.js';

describe("a mount's status and why", () => {
  const mount = { installationId: '9001', removedFromAppAt: null };
  const linked = { installationId: '9001', suspendedAt: null };

  it('is connected while the link is its installation, not suspended, and the repo is shared', () => {
    expect(mountStatus(linked, mount)).toEqual({ status: 'connected', statusReason: null });
  });

  it('says why it is disconnected', () => {
    expect(mountStatus(null, mount)).toEqual({ status: 'disconnected', statusReason: 'not_connected' });
    expect(mountStatus({ installationId: '42', suspendedAt: null }, mount)).toEqual({ status: 'disconnected', statusReason: 'not_connected' });
    expect(mountStatus({ ...linked, suspendedAt: new Date() }, mount)).toEqual({ status: 'disconnected', statusReason: 'suspended' });
    expect(mountStatus(linked, { ...mount, removedFromAppAt: new Date() })).toEqual({ status: 'disconnected', statusReason: 'removed_from_app' });
  });
});
