// A merchant's own app (contracts/plugins.md, "A merchant's own app"): Shopify's client-credentials
// connect, the store's address as people type it, and the connect service's refusals in the
// form's words. Framework-free.

/**
 * The connect service's refusals of a merchant's own app (its `details.reason`; Shopify's
 * `SHOPIFY_CONNECT_REFUSALS`), in the form's words, with the field to fix.
 */
export const CLIENT_CREDENTIAL_REFUSALS: Record<string, { message: string; field: 'shop' | 'clientId' | 'clientSecret' | null }> = {
  shop_invalid: { message: 'Use the store’s myshopify.com address, like acme.myshopify.com.', field: 'shop' },
  shop_not_found: { message: 'Shopify has no store at that address. Check its myshopify.com address.', field: 'shop' },
  shop_mismatch: { message: 'These credentials are for another store. Use the store the app is installed on.', field: 'shop' },
  shop_not_permitted: { message: 'This app can’t be used with that store: make the app in the store’s own organization, then install it there.', field: 'shop' },
  credentials_rejected: { message: 'Shopify didn’t accept this client ID and secret. Copy them again from the app’s settings, and check the app is installed on the store.', field: 'clientSecret' },
  credentials_missing: { message: 'Paste the app’s client ID and its secret.', field: 'clientId' },
  admin_api_refused: { message: 'Shopify refused the app access to the store’s Admin API. Check the app’s access scopes and any IP allowlist, then try again.', field: null },
  not_supported: { message: 'This provider doesn’t connect with an app’s client credentials here.', field: null },
};

/** A Shopify store's myshopify.com address from what was typed: `acme`, `Acme.myshopify.com`, its admin address (`https://acme.myshopify.com/admin`, `https://admin.shopify.com/store/acme`). */
export function shopDomain(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let text = value.trim().toLowerCase();
  if (!text || text.length > 255) return null;
  const admin = /^(?:https?:\/\/)?admin\.shopify\.com\/store\/([a-z0-9-]+)/.exec(text);
  text = admin ? admin[1]! : text.replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
  if (/^[a-z0-9][a-z0-9-]{0,62}$/.test(text)) text = `${text}.myshopify.com`;
  return /^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/.test(text) ? text : null;
}
