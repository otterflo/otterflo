import { describe, expect, it } from 'vitest';
import { CLIENT_CREDENTIAL_REFUSALS, shopDomain } from '../merchant-apps.js';

describe("a merchant's own app", () => {
  it("reads a Shopify store's address the ways people type it", () => {
    expect(shopDomain('acme.myshopify.com')).toBe('acme.myshopify.com');
    expect(shopDomain('  Acme-Store.MyShopify.com ')).toBe('acme-store.myshopify.com');
    expect(shopDomain('acme')).toBe('acme.myshopify.com');
    expect(shopDomain('https://acme.myshopify.com/admin/settings')).toBe('acme.myshopify.com');
    expect(shopDomain('https://admin.shopify.com/store/acme-outlet/products')).toBe('acme-outlet.myshopify.com');
    for (const wrong of ['', 'shop.acme.example', 'acme.myshopify.com.evil.example', '-acme', 'ac me', 42, null]) expect(shopDomain(wrong)).toBeNull();
  });

  it("has words for each of the connect service's refusals, and the field to fix", () => {
    expect(Object.keys(CLIENT_CREDENTIAL_REFUSALS).sort()).toEqual(
      ['admin_api_refused', 'credentials_missing', 'credentials_rejected', 'not_supported', 'shop_invalid', 'shop_mismatch', 'shop_not_found', 'shop_not_permitted'].sort(),
    );
    expect(CLIENT_CREDENTIAL_REFUSALS.credentials_rejected!.field).toBe('clientSecret');
    expect(CLIENT_CREDENTIAL_REFUSALS.shop_mismatch!.field).toBe('shop');
  });
});
