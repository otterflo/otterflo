import { describe, expect, it } from 'vitest';
import { readBillingUpdated, readPlanRef } from '../billing-wire.js';

describe('readPlanRef', () => {
  it("reads the plan's id, name and known features", () => {
    expect(readPlanRef({ id: 'business', name: 'Business', features: ['audit_log', 'saml_sso', 'teleport', 'audit_log'] })).toEqual({ id: 'business', name: 'Business', features: ['audit_log', 'saml_sso'] });
  });

  it("takes an older cloud's name alone, and nothing that isn't a plan", () => {
    expect(readPlanRef({ name: 'Team' })).toEqual({ id: 'team', name: 'Team', features: [] });
    expect(readPlanRef(null)).toBeNull();
    expect(readPlanRef({ id: 'pro' })).toBeNull();
  });
});

describe('readBillingUpdated', () => {
  it('reads the event the contract describes', () => {
    expect(readBillingUpdated({ workspaceId: 'ws', plan: { id: 'pro', name: 'Pro', features: [] }, status: 'past_due' })).toEqual({ workspaceId: 'ws', plan: { id: 'pro', name: 'Pro', features: [] }, status: 'past_due' });
    expect(readBillingUpdated({ workspaceId: 'ws', plan: { id: 'pro', name: 'Pro' }, status: 'weird' })?.status).toBeNull();
    expect(readBillingUpdated({ plan: { id: 'pro', name: 'Pro' } })).toBeNull();
  });
});
