// Built-in lookups in the web app: the REST answers of the Lookups pages (contracts/lookups.md,
// "REST for the Lookups pages"). Money is US cents to 4 decimals; prices are micro-dollars.

import type { PluginOwner } from "@/features/plugins/types";

/** What one unit is, as the catalog prices it. */
export type LookupUnit = "call" | "results" | "page" | "match" | "keyword";

/** A lookup's price, at cost. 1 cent = 10,000 micros. */
export interface LookupPrice {
  unit: LookupUnit;
  /** The list price of one unit: the most one unit costs. */
  micros: number;
  /** The least one unit costs ("from 0.1¢"). Equal to `micros` when there is one price. */
  fromMicros: number;
  /** What one unit costs most of the time, when a dearer backup source sets `micros`. */
  usualMicros?: number;
  /** `results`: the block size (10: per 10 results). */
  per?: number;
  unitsFrom?: string;
  missesCharged: boolean;
  variants?: Array<{ when: Record<string, string | number | boolean>; unit: LookupUnit; micros: number; fromMicros: number; usualMicros?: number; per?: number; unitsFrom?: string }>;
}

export interface LookupPlatform {
  id: string;
  name: string;
  /** A glyph id in features/plugins/provider-glyphs.ts (PLATFORM_GLYPHS). */
  logo: string;
}

/** Which lookup service the server has. */
export interface LookupBackend {
  kind: "cloud" | "own" | "none";
  ready: boolean;
  reason: "not_linked" | "service_off" | "plan_limit" | "cloud_unreachable" | "off" | null;
  canLink: boolean;
}

/** `active`: on with something on and available; `off`: its switch is off; `coming_soon`: nothing in it available. */
export type CategoryStatus = "active" | "off" | "coming_soon";

export interface LookupCategory {
  id: string;
  title: string;
  /** A Hugeicons name; the screens draw their own two-tone icon by `id` (category-icons.tsx). */
  icon: string;
  /** After the logos on P9's card: "and the open web", or "". */
  platformsNote: string;
  platforms: LookupPlatform[];
  on: boolean;
  offBy: { userId: string; name: string } | null;
  offAt: string | null;
  lookups: number;
  lookupsOn: number;
  available: number;
  /** The lowest `fromMicros` among its available lookups, or null. */
  fromMicros: number | null;
  monthCents: number;
  monthCalls: number;
  status: CategoryStatus;
}

/** One entry of P9's flat list: its search and the Off tab. */
export interface LookupListItem {
  id: string;
  category: string;
  title: string;
  /** Not in the contract's sample; matched by search when the API sends it. */
  summary?: string;
  on: boolean;
  available: boolean;
}

/** `GET /v1/workspaces/:id/lookups` (P9). */
export interface LookupsOverview {
  backend: LookupBackend;
  month: string;
  resetsAt: string;
  cap: { monthlyCapCents: number | null; spentCents: number; calls: number };
  newTeamFoldersOn: boolean;
  canManage: boolean;
  categories: LookupCategory[];
  lookups: LookupListItem[];
}

/** A connected plugin account that can answer a lookup instead (P11). */
export interface Answerer {
  accountId: string;
  provider: string;
  providerName: string;
  /** The account's own name: "Acme HubSpot". */
  name: string;
  /** The account at the provider ("acme.example"): its second line. Older servers leave it out. */
  handle?: string;
  owner: PluginOwner;
  createdBy?: { userId: string; name: string } | null;
}

export interface LookupAnsweredBy {
  accountId: string;
  provider: string;
  providerName: string;
  /** The account's own name: "Acme HubSpot". */
  name: string;
  /** The account at the provider: its second line. */
  handle?: string;
  owner: PluginOwner;
  setBy: { userId: string; name: string } | null;
}

/** `not_offered`: "Coming soon"; `paused`: "Not available right now". */
export type LookupUnavailableReason = "not_offered" | "paused";

/** One row of P10's list. */
export interface LookupRow {
  id: string;
  title: string;
  summary: string;
  platforms: LookupPlatform[];
  price: LookupPrice | null;
  on: boolean;
  available: boolean;
  reason: LookupUnavailableReason | null;
  answeredBy: LookupAnsweredBy | null;
  monthCalls: number;
  monthCents: number;
}

export interface TeamLookupRow {
  teamId: string;
  name: string;
  /** The team's effective value for the category. */
  on: boolean;
  monthCalls: number;
  monthCents: number;
}

/** `GET /v1/workspaces/:id/lookups/categories/:category` (P10). */
export interface LookupCategoryPage {
  category: Pick<LookupCategory, "id" | "title" | "icon" | "on" | "status" | "lookups" | "lookupsOn" | "monthCents" | "monthCalls" | "platforms"> &
    Partial<Pick<LookupCategory, "offBy" | "offAt" | "platformsNote">>;
  teams: TeamLookupRow[];
  newTeamFoldersOn: boolean;
  lookups: LookupRow[];
  /** Not in the contract's sample; the overview's `canManage` is used when it's missing. */
  canManage?: boolean;
}

/** `GET /v1/workspaces/:id/lookups/:lookup/answerers` (P11's menu). */
export interface LookupAnswerers {
  suggested: Answerer[];
  others: Answerer[];
  /** Providers that could answer it that the workspace hasn't connected. */
  connectProviders: string[];
}

/** `PATCH /v1/workspaces/:id/lookups/settings`. */
export interface LookupSettings {
  monthlyCapCents: number | null;
  newTeamFoldersOn: boolean;
}

export interface LookupPatch {
  on?: boolean;
  answeredBy?: { accountId: string } | null;
}
