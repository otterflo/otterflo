import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { isKeyProvider, keyCopy, keyError, keyProblem } from "../api-key";

describe("connecting with a pasted key (Stripe)", () => {
  it("takes a key only where there is no sign-in", () => {
    expect(isKeyProvider({ authMethods: ["api_key"] })).toBe(true);
    expect(isKeyProvider({ authMethods: ["oauth", "api_key"] })).toBe(false);
    expect(isKeyProvider({ authMethods: ["client_credentials"] })).toBe(false);
  });

  it("asks Stripe for a restricted key, and any other provider for its key", () => {
    expect(keyCopy("stripe", "Stripe")).toMatchObject({ label: "Restricted key", placeholder: "rk_live_…", steps: ["Make a key", "Pick its access", "Paste it here"] });
    expect(keyCopy("bing-webmaster", "Bing Webmaster")).toMatchObject({ label: "API key", hint: "A key you make in Bing Webmaster for Otterflo." });
  });

  it("says what's wrong before the key goes anywhere, and keeps Stripe's full keys on the page", () => {
    expect(keyProblem("stripe", "  ")).toBe("Paste the key.");
    expect(keyProblem("stripe", "rk_live_short")).toBe("Paste the whole key: it has no spaces.");
    expect(keyProblem("stripe", "rk_live_51Hx 0123456789abcdef")).toBe("Paste the whole key: it has no spaces.");
    for (const full of ["sk_live_0123456789abcdef", "pk_test_0123456789abcdef"]) expect(keyProblem("stripe", full)).toMatch(/^That’s a secret or publishable key/);
    expect(keyProblem("stripe", " rk_test_0123456789abcdef ")).toBeNull();
  });

  it("puts a refusal about the key under it, and the rest on the dialog's line", () => {
    const refused = (status: number, reason: string, field?: string) => new ApiError("api", status, "invalid", "Stripe refused this key.", { error: { code: "invalid", message: "…", reason, ...(field ? { field } : {}) } });
    expect(keyError(refused(400, "key_rejected"))).toEqual({ field: "apiKey", message: "Stripe refused this key." });
    expect(keyError(refused(400, "restricted_key_required")).field).toBe("apiKey");
    expect(keyError(refused(400, "other", "apiKey")).field).toBe("apiKey");
    expect(keyError(refused(409, "bound_in_workspace")).field).toBeNull();
    expect(keyError(refused(409, "owner_mismatch")).field).toBeNull();
    expect(keyError(new Error("offline"))).toEqual({ field: null, message: "offline" });
  });
});
