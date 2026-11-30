/*
 * A merchant's own app (contracts/plugins.md, "A merchant's own app"): Shopify's connect with the
 * store's address and its app's client ID and secret, as plain functions. The dialog draws it
 * (./connect-dialog.tsx); the API answers its refusals with the field to fix.
 */
import { isApiError } from "@/lib/http/errors";
import type { CatalogEntry } from "./types";

export interface MerchantAppDraft {
  /** The store's name, as in `<name>.myshopify.com`. */
  store: string;
  clientId: string;
  clientSecret: string;
}

export type MerchantAppField = "store" | "clientId" | "clientSecret";

export const emptyMerchantApp = (): MerchantAppDraft => ({ store: "", clientId: "", clientSecret: "" });

/** An entry that connects with a merchant's own app, not a sign-in (Shopify, while Otterflo has no public app for it). */
export function isMerchantApp(entry: Pick<CatalogEntry, "authMethods">): boolean {
  return entry.authMethods.includes("client_credentials") && !entry.authMethods.includes("oauth");
}

/**
 * The store's name from what was typed or pasted: `acme`, `acme.myshopify.com`, its admin
 * address (`https://admin.shopify.com/store/acme`, `https://acme.myshopify.com/admin`).
 */
export function storeName(text: string): string {
  let value = text.trim().toLowerCase();
  const admin = /^(?:https?:\/\/)?admin\.shopify\.com\/store\/([a-z0-9-]+)/.exec(value);
  if (admin) return admin[1]!;
  value = value.replace(/^https?:\/\//, "").replace(/[/?#].*$/, "");
  return value.replace(/\.myshopify\.com$/, "");
}

/** What's missing before it can go, by field; empty when it can. */
export function merchantAppProblems(draft: MerchantAppDraft): Partial<Record<MerchantAppField, string>> {
  const problems: Partial<Record<MerchantAppField, string>> = {};
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(storeName(draft.store))) problems.store = "The store’s name, as in acme.myshopify.com.";
  if (!/^[\x21-\x7e]{1,512}$/.test(draft.clientId.trim())) problems.clientId = "Paste the app’s client ID.";
  if (!/^[\x21-\x7e]{8,4096}$/.test(draft.clientSecret.trim())) problems.clientSecret = "Paste the whole client secret.";
  return problems;
}

/** The body's own fields for `POST …/plugins/accounts/client-credentials`. */
export function merchantAppBody(draft: MerchantAppDraft): { shop: string; clientId: string; clientSecret: string } {
  return { shop: `${storeName(draft.store)}.myshopify.com`, clientId: draft.clientId.trim(), clientSecret: draft.clientSecret.trim() };
}

/** Where a refusal goes: under its field (the API's `field`), or the dialog's line. */
export function merchantAppError(error: unknown): { field: MerchantAppField | null; message: string } {
  const message = error instanceof Error ? error.message : "Couldn't connect. Try again.";
  if (!isApiError(error)) return { field: null, message };
  const field = (error.body as { error?: { field?: unknown } } | undefined)?.error?.field;
  if (field === "shop") return { field: "store", message };
  if (field === "clientId" || field === "clientSecret") return { field, message };
  return { field: null, message };
}
