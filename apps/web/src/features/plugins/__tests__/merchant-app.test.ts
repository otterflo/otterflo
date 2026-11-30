import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { emptyMerchantApp, isMerchantApp, merchantAppBody, merchantAppError, merchantAppProblems, storeName } from "../merchant-app";

describe("a merchant's own app (Shopify)", () => {
  it("connects with client credentials only where there is no sign-in", () => {
    expect(isMerchantApp({ authMethods: ["client_credentials"] })).toBe(true);
    expect(isMerchantApp({ authMethods: ["oauth", "client_credentials"] })).toBe(false);
    expect(isMerchantApp({ authMethods: ["api_key"] })).toBe(false);
  });

  it("reads the store's name however it was typed or pasted", () => {
    expect(storeName("acme")).toBe("acme");
    expect(storeName(" Acme.myshopify.com ")).toBe("acme");
    expect(storeName("https://acme.myshopify.com/admin/products")).toBe("acme");
    expect(storeName("https://admin.shopify.com/store/acme-outlet/settings")).toBe("acme-outlet");
  });

  it("says what's missing, and sends the store's whole address", () => {
    expect(merchantAppProblems(emptyMerchantApp())).toEqual({ store: expect.any(String), clientId: expect.any(String), clientSecret: expect.any(String) });
    const draft = { store: "acme.myshopify.com", clientId: " acme-client ", clientSecret: "shpss_0123456789" };
    expect(merchantAppProblems(draft)).toEqual({});
    expect(merchantAppProblems({ ...draft, clientSecret: "short" })).toEqual({ clientSecret: "Paste the whole client secret." });
    expect(merchantAppBody(draft)).toEqual({ shop: "acme.myshopify.com", clientId: "acme-client", clientSecret: "shpss_0123456789" });
  });

  it("puts a refusal under the field the API names", () => {
    const refused = (field: string | undefined) => new ApiError("api", 400, "invalid", "Shopify didn’t accept this client ID and secret.", { error: { code: "invalid", message: "…", field, reason: "credentials_rejected" } });
    expect(merchantAppError(refused("clientSecret"))).toEqual({ field: "clientSecret", message: "Shopify didn’t accept this client ID and secret." });
    expect(merchantAppError(refused("shop")).field).toBe("store");
    expect(merchantAppError(refused(undefined)).field).toBeNull();
    expect(merchantAppError(new Error("offline"))).toEqual({ field: null, message: "offline" });
  });
});
