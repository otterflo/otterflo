import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import type { Feature } from '../../lib/billing-wire.js';
import { featureAllowed, planFeatureRefusal, type WorkspacePlanView, WorkspacePlansService } from '../../services/workspace-plans.service.js';
import { PlanFeatureGuard } from '../plan-feature.guard.js';

const WS = '0b9e2c1a-4f3d-4e6b-9a7c-1d2e3f4a5b6c';
const actor = { userId: '7c6b5a4f-3e2d-4c1b-8a9f-0e1d2c3b4a5f', name: 'Alex Morgan', email: 'alex@acme.example', image: null, apiKey: null, activeWorkspaceId: null };

/** The guard on a route that needs `feature`, with the workspace's plan as `view` says. */
function guarded(feature: Feature | undefined, view: WorkspacePlanView) {
  const reflector = { getAllAndOverride: () => feature } as unknown as Reflector;
  const plans = {
    requireFeature: async (_actor: unknown, workspaceId: string, wanted: Feature) => {
      expect(workspaceId).toBe(WS);
      if (!featureAllowed(view, wanted)) throw planFeatureRefusal(wanted);
    },
  } as unknown as WorkspacePlansService;
  const guard = new PlanFeatureGuard(reflector, plans);
  const context = { getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => ({ actor, params: { id: WS } }) }) };
  return guard.canActivate(context as never);
}

const hosted = (id: string, features: Feature[]): WorkspacePlanView => ({ plan: { id, name: id, features }, status: 'active', gated: true, manageUrl: null });

describe('PlanFeatureGuard', () => {
  it('refuses a gated route on Free, with the feature and the plan it comes with', async () => {
    await expect(guarded('audit_log', hosted('free', []))).rejects.toMatchObject({
      code: 'forbidden',
      message: 'The audit log comes with the Business plan.',
      details: { reason: 'plan_feature', feature: 'audit_log' },
    });
    await expect(guarded('saml_sso', hosted('team', []))).rejects.toMatchObject({ details: { reason: 'plan_feature', feature: 'saml_sso' } });
  });

  it('passes on Business', async () => {
    await expect(guarded('audit_log', hosted('business', ['agent_edit_approvals', 'saml_sso', 'audit_log', 'priority_support']))).resolves.toBe(true);
  });

  it('passes where nothing is gated: a self-hosted server, linked or not', async () => {
    await expect(guarded('audit_log', { plan: { id: 'free', name: 'Free', features: [] }, status: null, gated: false, manageUrl: null })).resolves.toBe(true);
    await expect(guarded('audit_log', { plan: null, status: null, gated: false, manageUrl: null })).resolves.toBe(true);
  });

  it('lets a route without a feature through', async () => {
    await expect(guarded(undefined, hosted('free', []))).resolves.toBe(true);
  });

  it('refuses when a hosted plan is unknown (the cloud never said)', () => {
    expect(featureAllowed({ plan: null, gated: true }, 'audit_log')).toBe(false);
  });
});
