/*
 * The built-in lookups as Discover shows them (P12's Built-in Lookups), until the lookups feature
 * (features/lookups, its own stream) lands: then `LookupCategoryCard` from
 * features/lookups/category-card.tsx replaces `LookupCategoryCardStub`, with the same props.
 * It reads `GET /v1/workspaces/:id/lookups` (contracts/lookups.md, "REST for the Lookups pages");
 * a server without it (`404`) shows the contract's catalog, every lookup on.
 */
import { queryOptions } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  AirplaneTakeOff01Icon,
  BankIcon,
  Briefcase01Icon,
  BubbleChatIcon,
  ChartLineData01Icon,
  HugeiconsIcon,
  type IconSvgElement,
  News01Icon,
  Search01Icon,
  ShoppingBag01Icon,
  UserAdd01Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import { discoverAt } from "./routes";

/** A category of `GET …/lookups` (contracts/lookups.md §4): what the card needs. */
export interface LookupCategorySummary {
  id: string;
  title: string;
  icon: string;
  lookups: number;
  lookupsOn: number;
  available: number;
  /** The least one unit of an available lookup costs, in micro-dollars; null when none is available. */
  fromMicros: number | null;
  status: "active" | "off" | "coming_soon";
  offBy?: { userId: string; name: string } | null;
}

export interface LookupsSummary {
  backend: { kind: "cloud" | "own" | "none"; ready: boolean; reason: string | null; canLink: boolean };
  categories: LookupCategorySummary[];
  lookups: Array<{ id: string; on: boolean; available: boolean }>;
  canManage: boolean;
}

const category = (id: string, title: string, icon: string, lookups: number, available: number, fromMicros: number | null): LookupCategorySummary => ({
  id,
  title,
  icon,
  lookups,
  lookupsOn: lookups,
  available,
  fromMicros,
  status: available > 0 ? "active" : "coming_soon",
});

/** The contract's 9 categories and 50 lookups, wave 1 available (contracts/lookups.md, "The 50 lookups"). */
export const CONTRACT_CATEGORIES: readonly LookupCategorySummary[] = [
  category("search_seo", "Search & SEO", "SearchArea01Icon", 10, 4, 2000),
  category("social", "Social media", "BubbleChatIcon", 8, 0, null),
  category("lead_gen", "Lead gen", "UserAdd01Icon", 8, 4, 4000),
  category("news", "News", "News01Icon", 2, 2, 2000),
  category("ecommerce", "E-commerce", "ShoppingBag01Icon", 5, 0, null),
  category("travel", "Travel", "AirplaneTakeOff01Icon", 5, 0, null),
  category("finance", "Finance", "ChartLineData01Icon", 6, 0, null),
  category("jobs", "Job data", "Briefcase01Icon", 3, 0, null),
  category("government", "Government data", "BankIcon", 3, 0, null),
];

const fallback = (): LookupsSummary => ({
  backend: { kind: "cloud", ready: true, reason: null, canLink: false },
  categories: [...CONTRACT_CATEGORIES],
  lookups: [],
  canManage: false,
});

export const lookupsSummaryQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspaces", workspaceId, "lookups", "discover"] as const,
    queryFn: async (): Promise<LookupsSummary> => {
      try {
        return await api.request<LookupsSummary>("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/lookups`);
      } catch (error) {
        if (isApiError(error, "not_found")) return fallback();
        throw error;
      }
    },
    staleTime: 60_000,
    retry: false,
  });

/** How many lookups are on and available: the side panel's count (every lookup before the API answers). */
export function lookupsOnCount(summary: LookupsSummary | undefined, total: number): number {
  if (!summary?.lookups.length) return summary ? summary.categories.reduce((sum, row) => sum + row.lookups, 0) || total : total;
  return summary.lookups.filter((lookup) => lookup.on && lookup.available).length;
}

/** "0.2¢", "2¢", "$1.20": under a cent, one significant digit. */
export function priceLabel(micros: number): string {
  const cents = micros / 10_000;
  if (cents < 1) return `${Number(cents.toPrecision(1))}¢`;
  if (cents < 100) return `${Number(cents.toFixed(1))}¢`;
  return `$${(cents / 100).toFixed(2)}`;
}

/** "10 lookups · from 0.2¢". */
export function lookupsLine(row: Pick<LookupCategorySummary, "lookups" | "fromMicros">): string {
  const count = `${row.lookups} ${row.lookups === 1 ? "lookup" : "lookups"}`;
  return row.fromMicros === null ? count : `${count} · from ${priceLabel(row.fromMicros)}`;
}

const ICONS: Record<string, IconSvgElement> = {
  SearchArea01Icon: Search01Icon,
  BubbleChatIcon,
  UserAdd01Icon,
  News01Icon,
  ShoppingBag01Icon,
  AirplaneTakeOff01Icon,
  ChartLineData01Icon,
  Briefcase01Icon,
  BankIcon,
};

/** Each category's tile, as P12 draws them. */
const TINTS: Record<string, string> = {
  search_seo: "bg-tint text-primary",
  social: "bg-[#F1EDFF] text-[#6D4AE8] dark:bg-[#6D4AE8]/15 dark:text-[#B9A6FF]",
  lead_gen: "bg-[#E3F5F3] text-[#0F766E] dark:bg-[#0F766E]/20 dark:text-[#7FD6CB]",
  news: "bg-[#EEF1F5] text-[#334155] dark:bg-white/8 dark:text-[#C5CEDB]",
  ecommerce: "bg-[#FFF4E0] text-[#B45309] dark:bg-[#B45309]/20 dark:text-[#F5C27A]",
  travel: "bg-[#E6F1FF] text-[#1D4ED8] dark:bg-[#1D4ED8]/20 dark:text-[#93B4F5]",
  finance: "bg-[#E8F6EE] text-[#15803D] dark:bg-[#15803D]/20 dark:text-[#86D3A2]",
  jobs: "bg-[#FDECEC] text-[#B42318] dark:bg-[#B42318]/20 dark:text-[#F1A39C]",
  government: "bg-[#EEF1F5] text-[#334155] dark:bg-white/8 dark:text-[#C5CEDB]",
};

/**
 * A lookups category as a card (P12's Built-in Lookups; the lookups feature's
 * `LookupCategoryCard compact`): icon tile, title, "10 lookups · from 0.1¢", Built-in badge, and
 * Active ("9 of 10 on"), Inactive (Turn on, for who manages lookups) or Coming soon.
 */
export function LookupCategoryCardStub({ category: row, compact = true }: { category: LookupCategorySummary; compact?: boolean }) {
  const quiet = row.status !== "active";
  const on = Math.min(row.lookupsOn, row.available);
  return (
    <Link
      {...discoverAt.lookupCategory(row.id)}
      data-lookup-category={row.id}
      className={cn(
        "relative flex min-w-0 flex-col gap-3 rounded-[10px] border border-border bg-background p-3.5 outline-none hover:bg-sidebar focus-visible:bg-accent",
        compact ? "" : "min-h-[120px]",
      )}
    >
      <span className="flex min-w-0 items-center gap-2.5 pr-14">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-md", quiet ? "bg-subtle text-muted-foreground" : (TINTS[row.id] ?? "bg-tint text-primary"))}>
          <HugeiconsIcon icon={ICONS[row.icon] ?? Search01Icon} strokeWidth={1.75} aria-hidden className="size-4" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className={cn("truncate text-sm font-semibold", quiet ? "text-muted-foreground" : "text-foreground")}>{row.title}</span>
          <span className="truncate text-[12px] leading-4 text-muted-foreground">{lookupsLine(row)}</span>
        </span>
      </span>
      <span className="flex items-center gap-1.5 text-[12px] leading-4">
        {row.status === "active" ? (
          <>
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
            <span className="font-medium text-success">Active</span>
            <span className="text-muted-foreground">
              · {on} of {row.available} on
            </span>
          </>
        ) : row.status === "off" ? (
          <>
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-muted-foreground/60" />
            <span className="font-medium text-muted-foreground">Inactive</span>
            <span className="font-medium text-primary">· Turn on</span>
          </>
        ) : (
          <>
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-muted-foreground/40" />
            <span className="font-medium text-muted-foreground">Coming soon</span>
          </>
        )}
      </span>
      <span className={cn("absolute top-3 right-3 rounded-[4px] px-[5px] text-2xs leading-4 font-medium", quiet ? "bg-subtle text-muted-foreground" : "bg-tint text-primary")}>Built-in</span>
    </Link>
  );
}

/** The no-backend line (contracts/lookups.md, "States"): no lookup service here. */
export function noLookupsLine(summary: LookupsSummary | undefined): string | null {
  if (!summary || summary.backend.kind !== "none") return null;
  return "Lookups need Otterflo Cloud or a lookup service of this server's own.";
}
