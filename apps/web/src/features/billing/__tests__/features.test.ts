import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { featureAllowed, planFeatureRefusal } from "../features";
import type { Feature, WorkspacePlan } from "../types";

const hosted = (features: Feature[]): WorkspacePlan => ({
  plan: { id: "team", name: "Team", features },
  status: "active",
  gated: true,
  manageUrl: "https://otterflo.com/w/acme/settings/billing",
});

describe("useFeature's answer (contracts/product-api.md, A workspace's plan and features)", () => {
  it("is the plan's features where gated", () => {
    expect(featureAllowed(hosted([]), "saml_sso")).toBe(false);
    expect(featureAllowed(hosted(["saml_sso", "audit_log"]), "saml_sso")).toBe(true);
    expect(featureAllowed({ plan: null, status: "free", gated: true, manageUrl: null }, "audit_log")).toBe(false);
  });

  it("is everything where not gated: a self-hosted server, linked or not", () => {
    expect(featureAllowed({ plan: { id: "pro", name: "Pro", features: [] }, status: null, gated: false, manageUrl: "https://app.otterflo.com/account/billing" }, "agent_edit_approvals")).toBe(true);
    expect(featureAllowed({ plan: null, status: null, gated: false, manageUrl: null }, "saml_sso")).toBe(true);
  });

  it("offers nothing gated before the plan is known", () => {
    expect(featureAllowed(undefined, "audit_log")).toBe(false);
    expect(featureAllowed(null, "audit_log")).toBe(false);
  });

  it("reads a plan_feature refusal", () => {
    const refusal = new ApiError("api", 403, "forbidden", "SAML SSO comes with the Business plan.", {
      error: { code: "forbidden", message: "SAML SSO comes with the Business plan.", reason: "plan_feature", feature: "saml_sso" },
    });
    expect(planFeatureRefusal(refusal)).toEqual({ feature: "saml_sso", message: "SAML SSO comes with the Business plan." });
    expect(planFeatureRefusal(new ApiError("api", 403, "forbidden", "No", { error: { code: "forbidden", message: "No" } }))).toBeNull();
    expect(planFeatureRefusal(new Error("boom"))).toBeNull();
  });
});
