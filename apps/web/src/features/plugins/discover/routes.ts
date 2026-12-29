/*
 * Discover's addresses (contracts/lookups.md, "6. The product web", "Addresses"): Discover with a
 * category, a search or the Connected tab; an app's page with a request and the connect dialog.
 * The Lookups pages' are the lookups feature's (`lookupsAt`, features/lookups/routes.ts).
 */
import { type Target, WORKSPACE } from "@/lib/links";
import { type DiscoverCategory, isDiscoverCategory } from "./marketplace";

export const discoverAt = {
  /** The Plugins page, with `?tab=connected` what is connected. `/plugins/discover` goes here. */
  discover: (): Target => ({ to: `${WORKSPACE}/plugins` }),
  /** An app's page. `?connect=1` opens the connect dialog. */
  app: (provider: string): Target => ({ to: `${WORKSPACE}/plugins/discover/$provider`, params: { provider } }),
  /** The workspace's plugin policy: any plugin or only approved ones, Asked for, the apps and their tool rules. Owners and admins. */
  policy: (): Target => ({ to: `${WORKSPACE}/plugins/policy` }),
};

export interface DiscoverSearch {
  category?: DiscoverCategory;
  q?: string;
  tab?: "connected";
  /** With the Connected tab: only what this team folder can use (the side panel's folders). */
  team?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateDiscoverSearch(search: Record<string, unknown>): DiscoverSearch {
  // A team folder only filters what is connected.
  const team = typeof search.team === "string" && UUID.test(search.team) ? search.team : undefined;
  return {
    ...(isDiscoverCategory(search.category) && search.category !== "all" ? { category: search.category } : {}),
    ...(typeof search.q === "string" && search.q.trim() ? { q: search.q.slice(0, 100) } : {}),
    ...(search.tab === "connected" || team ? { tab: "connected" as const } : {}),
    ...(team ? { team } : {}),
  };
}

export interface AppSearch {
  /** The request the page answers: its banner, and the folders the connect dialog starts with. */
  request?: string;
  /** Opens the connect dialog once the page loads (the Inbox's Approve). */
  connect?: 1;
  /** With `connect`: this person's own account, for a team folder that uses the app each person's way. */
  owner?: "me";
  /** The connected account the page opens on: an account's old address comes here with it. */
  account?: string;
}

export function validateAppSearch(search: Record<string, unknown>): AppSearch {
  return {
    ...(typeof search.request === "string" && UUID.test(search.request) ? { request: search.request } : {}),
    ...(search.connect === 1 || search.connect === "1" || search.connect === true ? { connect: 1 as const } : {}),
    ...(search.owner === "me" ? { owner: "me" as const } : {}),
    ...(typeof search.account === "string" && UUID.test(search.account) ? { account: search.account } : {}),
  };
}

/** A provider id as the catalog writes it. */
export const isProviderId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(value);
