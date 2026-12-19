/*
 * Discover's addresses (contracts/lookups.md, "6. The product web", "Addresses"): Discover with a
 * category, a search or the Connected tab; an app's page with a request and the connect dialog; the
 * Lookups pages, whose screens are the lookups feature's.
 */
import { type Target, WORKSPACE } from "@/lib/links";
import { type DiscoverCategory, isDiscoverCategory } from "./marketplace";

export const discoverAt = {
  /** Discover (P12, P15 with `?tab=connected`). */
  discover: (): Target => ({ to: `${WORKSPACE}/plugins/discover` }),
  /** An app's page (P13; `?connect=1` opens P14). */
  app: (provider: string): Target => ({ to: `${WORKSPACE}/plugins/discover/$provider`, params: { provider } }),
  /** Lookups (P9). */
  lookups: (): Target => ({ to: `${WORKSPACE}/plugins/lookups` }),
  /** A lookups category (P10). */
  lookupCategory: (category: string): Target => ({ to: `${WORKSPACE}/plugins/lookups/$category`, params: { category } }),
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
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateAppSearch(search: Record<string, unknown>): AppSearch {
  return {
    ...(typeof search.request === "string" && UUID.test(search.request) ? { request: search.request } : {}),
    ...(search.connect === 1 || search.connect === "1" || search.connect === true ? { connect: 1 as const } : {}),
  };
}

/** A provider id as the catalog writes it. */
export const isProviderId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(value);
