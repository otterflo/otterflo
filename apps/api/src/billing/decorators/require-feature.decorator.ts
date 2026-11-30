import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import type { Feature } from '../lib/billing-wire.js';
import { PlanFeatureGuard } from '../guards/plan-feature.guard.js';

export const REQUIRED_FEATURE = 'otterflo:required-feature';

/**
 * A route of a workspace (`:id`) that needs a Business feature: refused with `403` `plan_feature`
 * where the workspace's plan gates it and lacks it (contracts/product-api.md, "A workspace's plan and
 * features"). Nothing that exists today is gated (decided 2026-11-30).
 */
export const RequireFeature = (feature: Feature) => applyDecorators(SetMetadata(REQUIRED_FEATURE, feature), UseGuards(PlanFeatureGuard));
