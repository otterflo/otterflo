/*
 * Business features (contracts/product-api.md, "A workspace's plan and features"): a route that
 * needs one refuses where the plan is `gated` and lacks it (`403 forbidden`, `reason:
 * "plan_feature"`). The web app answers the same before asking. Nothing that exists today is
 * gated: Ask cards and the history of agents' edits stay on every plan (decided 2026-11-30).
 */
import { isApiError } from "@/lib/http/errors";
import { FEATURE_LABELS } from "./format";
import type { Feature, WorkspacePlan } from "./types";

/**
 * Whether the workspace has a feature: `!gated || plan.features.includes(feature)`. A self-hosted
 * server is never gated (its Business features come with the `ee/` license). Before the plan is
 * known, nothing gated is offered: undefined answers false.
 */
export function featureAllowed(answer: WorkspacePlan | null | undefined, feature: Feature): boolean {
  if (!answer) return false;
  if (!answer.gated) return true;
  return answer.plan?.features.includes(feature) ?? false;
}

/** A `plan_feature` refusal: which feature, and its sentence ("SAML SSO comes with the Business plan."). Null for other errors. */
export function planFeatureRefusal(error: unknown): { feature: Feature | null; message: string } | null {
  if (!isApiError(error, "forbidden") || !error.body || typeof error.body !== "object") return null;
  const body = (error.body as { error?: { reason?: unknown; feature?: unknown } }).error;
  if (body?.reason !== "plan_feature") return null;
  const feature = typeof body.feature === "string" && body.feature in FEATURE_LABELS ? (body.feature as Feature) : null;
  return { feature, message: error.message || (feature ? `${FEATURE_LABELS[feature]} comes with the Business plan.` : "This comes with the Business plan.") };
}
