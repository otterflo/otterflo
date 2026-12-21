/*
 * Discover's addresses (contracts/lookups.md, "6. The product web", "Addresses"): Discover with a
 * category, a search or the Connected tab; an app's page with a request and the connect dialog.
 * The Lookups pages' are the lookups feature's (`lookupsAt`, features/lookups/routes.ts).
 */
import { type Target, WORKSPACE } from "@/lib/links";
import { type DiscoverCategory, isDiscoverCategory } from "./marketplace";

export const discoverAt = {
  /** The Plugins page (P16; Discover until 2026-12-19, P12, P15 with `?tab=connected`): the section's main page. `/plugins/discover` goes here. */
  discover: (): Target => ({ to: `${WORKSPACE}/plugins` }),
  /** An app's page (P13; `?connect=1` opens P14). */
  app: (provider: string): Target => ({ to: `${WORKSPACE}/plugins/discover/$provider`, params: { provider } }),
  /** The workspace's plugin policy (P19): any plugin or only approved ones, Asked for, the apps and their tool rules. Owners and admins. */
  policy: (): Target => ({ to: `${WORKSPACE}/plugins/policy` }),
};

export interface DiscoverSearch {
  category?: DiscoverCategory;
  q?: string;
  tab?: "connected";
}

export function validateDiscoverSearch(search: Record<string, unknown>): DiscoverSearch {
  return {
    ...(isDiscoverCategory(search.category) && search.category !== "all" ? { category: search.category } : {}),
    ...(typeof search.q === "string" && search.q.trim() ? { q: search.q.slice(0, 100) } : {}),
    ...(search.tab === "connected" ? { tab: "connected" as const } : {}),
  };
}

export interface AppSearch {
  /** The request the page answers: its banner, and the folders the connect dialog starts with. */
  request?: string;
  /** Opens the connect dialog once the page loads (the Inbox's Approve). */
  connect?: 1;
  /** The connected account the page opens on: an account's old address comes here with it. */
  account?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateAppSearch(search: Record<string, unknown>): AppSearch {
  return {
    ...(typeof search.request === "string" && UUID.test(search.request) ? { request: search.request } : {}),
    ...(search.connect === 1 || search.connect === "1" || search.connect === true ? { connect: 1 as const } : {}),
    ...(typeof search.account === "string" && UUID.test(search.account) ? { account: search.account } : {}),
  };
}

/** A provider id as the catalog writes it. */
export const isProviderId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(value);
