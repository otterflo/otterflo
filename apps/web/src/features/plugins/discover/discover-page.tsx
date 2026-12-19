import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { CloudBanners } from "@/features/cloud/banners";
import { PageHeader } from "@/features/tasks/task-bits";
import { catalogQuery, connectedQuery } from "../api";
import { serverNotLinked } from "../format";
import { AppCard, AppTile } from "./app-card";
import { CategoryList } from "./category-list";
import { lookupsQuery } from "@/features/lookups/api";
import { LookupCategoryCard } from "@/features/lookups/category-card";
import { backendWords } from "@/features/lookups/empty-states";
import { lookupsAt } from "@/features/lookups/routes";
import { ConnectedTab } from "./connected-tab";
import { categoryInfo, categoryRows, connectedMatches, type DiscoverCategory, type DiscoverSort, discoverApps, LOOKUP_COUNT, popularApps } from "./marketplace";
import { RequestAppDialog } from "./request-app-dialog";
import { type DiscoverSearch, discoverAt } from "./routes";

const sectionTitle = "text-[15px] leading-[22px] font-semibold text-foreground";
const cardGrid = "grid min-w-0 grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3";

/** The Plugins activity's breadcrumb: Plugins › Discover (› an app). */
export function DiscoverCrumbs({ app }: { app?: string }) {
  return (
    <PageHeader>
      <Link {...at.plugins()} search={{}} className="shrink-0 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
        Plugins
      </Link>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {app ? (
        <>
          <Link {...discoverAt.discover()} search={{}} className="shrink-0 text-sm text-foreground outline-none hover:text-foreground focus-visible:text-foreground">
            Discover
          </Link>
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-sm text-foreground" aria-current="page">
            {app}
          </span>
        </>
      ) : (
        <span className="truncate text-sm text-foreground" aria-current="page">
          Discover
        </span>
      )}
    </PageHeader>
  );
}

/** A page of Discover's: full width, 32px sides, the header and its rows 20px apart (P12 to P15). */
export function DiscoverBody({ children }: { children: ReactNode }) {
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="flex w-full min-w-0 flex-col gap-5 px-4 pt-6 pb-12 @lg:px-8">{children}</div>
    </div>
  );
}

/**
 * Discover (P12, P15; contracts/lookups.md, "Discover"): the built-in lookups and the apps the
 * team connects, by category, with Popular and a search; the Connected tab says who signs in,
 * where, and what needs attention.
 */
export function DiscoverPage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as DiscoverSearch;
  const catalog = useQuery(catalogQuery(workspace.id));
  const connected = useQuery(connectedQuery(workspace.id));
  const lookups = useQuery({ ...lookupsQuery(workspace.id), retry: false });
  const tab = search.tab === "connected" ? "connected" : "all";
  const category: DiscoverCategory = search.category ?? "all";
  const [query, setQuery] = useState(search.q ?? "");
  const [sort, setSort] = useState<DiscoverSort>("popular");
  const [requesting, setRequesting] = useState(false);
  useEffect(() => setQuery(search.q ?? ""), [search.q]);

  const entries = catalog.data?.entries ?? [];
  const rows = connected.data ?? [];
  const byProvider = useMemo(() => new Map(rows.map((row) => [row.provider, row])), [rows]);
  const apps = discoverApps(entries, { category, query, sort, popular: catalog.data?.popular });
  const popular = popularApps(catalog.data).filter((entry) => category === "all" || entry.category === category);
  const lookupCategories = (lookups.data?.categories ?? []).filter((row) => !query.trim() || `${row.title} ${row.id}`.toLowerCase().includes(query.trim().toLowerCase()));
  const lookupCount = catalog.data?.categories?.find((row) => row.id === "lookups")?.count ?? LOOKUP_COUNT;
  const hosted = catalog.data?.cloud.mode === "hosted";
  const shownRows = rows.filter((row) => connectedMatches(row, query));
  const go = (next: Partial<DiscoverSearch>) =>
    void navigate({ ...discoverAt.discover(), search: (previous: DiscoverSearch) => ({ ...previous, ...next }), replace: true });

  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <DiscoverCrumbs />
      <DiscoverBody>
        <header className="flex items-end gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h1 className="text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground">Discover</h1>
            <p className="text-sm text-muted-foreground">
              {tab === "connected" ? "Apps your team connects with its own accounts. Agents use them under your rules." : "Built-in lookups, plus the apps your team connects with its own accounts. Agents use both under your rules."}
            </p>
          </div>
          <AddCustomMcp />
        </header>
        <div className="flex h-10 shrink-0 items-center gap-5 border-b border-border">
          <TabLink label="All" count={entries.length} selected={tab === "all"} onSelect={() => go({ tab: undefined })} />
          <TabLink label="Connected" count={connected.isPending ? null : rows.length} selected={tab === "connected"} onSelect={() => go({ tab: "connected" })} />
          <span className="flex-1" />
          <label className="flex h-7 w-[260px] min-w-0 shrink items-center gap-1.5 rounded-md border border-border px-2 focus-within:border-border-focus">
            <HugeiconsIcon icon={Search01Icon} strokeWidth={1.8} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              type="search"
              aria-label={tab === "connected" ? "Search connected apps" : "Search apps"}
              placeholder={tab === "connected" ? "Search connected apps" : `Search ${entries.length.toLocaleString("en-US")} apps`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
          </label>
        </div>
        <CloudBanners place="plugins" />
        {tab === "connected" ? (
          <ConnectedTab rows={shownRows} entries={entries} loading={connected.isPending} error={connected.isError} searching={query.trim().length > 0} onRetry={() => void connected.refetch()} />
        ) : (
          <div className="flex min-w-0 items-start gap-7">
            <div className="hidden @3xl:block">
              <CategoryList
                rows={categoryRows(catalog.data)}
                selected={category}
                onSelect={(next) => go({ category: next === "all" ? undefined : next })}
                onRequestApp={hosted ? () => setRequesting(true) : null}
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-7">
              {serverNotLinked(catalog.data) ? <NotLinkedLine canLink={!!catalog.data?.cloud.canLink} /> : null}
              {category === "all" || category === "lookups" ? (
                <section aria-label="Built-in Lookups" className="flex min-w-0 flex-col gap-3">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h2 className={sectionTitle}>Built-in Lookups</h2>
                    <span className="flex-1 text-[12px] leading-4 text-muted-foreground">No account needed · paid per call</span>
                    <Link {...lookupsAt.page()} className="text-xs font-medium text-primary outline-none hover:text-primary-hover focus-visible:underline">
                      All {lookupCount} lookups ›
                    </Link>
                  </div>
                  {lookups.isPending ? (
                    <CardSkeletons count={3} />
                  ) : lookups.isError ? (
                    <p className="text-sm text-muted-foreground">Lookups aren’t available on this server yet.</p>
                  ) : lookups.data && backendWords(lookups.data.backend) ? (
                    <p className="text-sm text-muted-foreground">{backendWords(lookups.data.backend)!.line}</p>
                  ) : (
                    <div className={cardGrid}>
                      {(category === "lookups" ? lookupCategories : lookupCategories.slice(0, 6)).map((row) => (
                        <LookupCategoryCard key={row.id} category={row} compact canManage={lookups.data?.canManage} />
                      ))}
                    </div>
                  )}
                </section>
              ) : null}
              {category !== "lookups" && !query.trim() && popular.length > 0 ? (
                <section aria-label={`Popular in ${workspace.name}`} className="flex min-w-0 flex-col gap-3">
                  <h2 className={sectionTitle}>Popular in {workspace.name}</h2>
                  <div className={cardGrid}>
                    {popular.map((entry) => (
                      <AppCard key={entry.provider} entry={entry} row={byProvider.get(entry.provider)} />
                    ))}
                  </div>
                </section>
              ) : null}
              {category !== "lookups" ? (
                <section aria-label={category === "all" ? "All apps" : categoryInfo(category).title} className="flex min-w-0 flex-col gap-3">
                  <div className="flex items-center gap-2">
                    <h2 className={cn(sectionTitle, "flex-1")}>{category === "all" ? "All apps" : categoryInfo(category).title}</h2>
                    <SortMenu value={sort} onChange={setSort} />
                  </div>
                  {catalog.isPending ? (
                    <CardSkeletons count={6} compact />
                  ) : catalog.isError ? (
                    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                      Can’t load the apps.
                      <Button size="sm" variant="outline" onClick={() => void catalog.refetch()}>
                        Try again
                      </Button>
                    </div>
                  ) : apps.length === 0 ? (
                    <EmptyApps searching={query.trim().length > 0} onClear={() => setQuery("")} onRequest={hosted ? () => setRequesting(true) : null} />
                  ) : (
                    <div className="grid min-w-0 grid-cols-1 gap-2 @2xl:grid-cols-2 @5xl:grid-cols-3">
                      {apps.map((entry) => (
                        <AppTile key={entry.provider} entry={entry} />
                      ))}
                    </div>
                  )}
                </section>
              ) : null}
            </div>
          </div>
        )}
      </DiscoverBody>
      <RequestAppDialog open={requesting} onClose={() => setRequesting(false)} />
    </ShortcutScope>
  );
}

function TabLink({ label, count, selected, onSelect }: { label: string; count: number | null; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-current={selected ? "page" : undefined}
      onClick={onSelect}
      className={cn("flex items-center gap-1.5 self-stretch border-b-2 outline-none focus-visible:text-foreground", selected ? "border-primary" : "border-transparent")}
    >
      <span className={cn("text-sm font-medium", selected ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>{label}</span>
      {count === null ? null : <span className="text-xs text-muted-foreground tabular-nums">{count.toLocaleString("en-US")}</span>}
    </button>
  );
}

/**
 * Add custom MCP (P12): not in this build (contracts/lookups.md, "Not in v1"); there's no place to
 * add an MCP server here yet, so the button waits, saying so.
 */
function AddCustomMcp() {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="shrink-0 self-center" />}>
        <Button size="sm" disabled aria-describedby="add-custom-mcp-soon">
          <HugeiconsIcon icon={Add01Icon} strokeWidth={2.2} data-icon="inline-start" />
          Add custom MCP
        </Button>
      </TooltipTrigger>
      <TooltipContent id="add-custom-mcp-soon">Custom MCP servers are coming soon.</TooltipContent>
    </Tooltip>
  );
}

function SortMenu({ value, onChange }: { value: DiscoverSort; onChange: (next: DiscoverSort) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="gap-1.5 font-normal" />}>
        <span className="text-muted-foreground">Sort</span>
        <span className="text-foreground">{value === "name" ? "Name" : "Popular"}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-36">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(next as DiscoverSort)}>
          <DropdownMenuRadioItem value="popular">Popular</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="name">Name</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CardSkeletons({ count, compact = false }: { count: number; compact?: boolean }) {
  return (
    <div aria-busy="true" className={cardGrid}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={cn("flex items-center gap-2.5 rounded-[10px] border border-border p-3.5", compact ? "h-14" : "h-[92px]")}>
          <Skeleton className="size-8 rounded-md" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

function EmptyApps({ searching, onClear, onRequest }: { searching: boolean; onClear: () => void; onRequest: (() => void) | null }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <p role="status">{searching ? "No app by that name here." : "Nothing to connect in this category yet."}</p>
      {searching ? (
        <Button variant="link" onClick={onClear}>
          Clear search
        </Button>
      ) : null}
      {onRequest ? (
        <Button variant="link" onClick={onRequest}>
          Request an app
        </Button>
      ) : null}
    </div>
  );
}

/** W132's line while the server isn't linked: apps are gray until it is. */
function NotLinkedLine({ canLink }: { canLink: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-[10px] border border-dashed border-border-focus py-2 pr-2 pl-3">
      <p className="min-w-0 flex-1 text-sm text-foreground">
        {canLink ? "Link this server to Otterflo Cloud to connect these apps." : "A server admin can link this server to Otterflo Cloud to connect these apps."}
      </p>
      {canLink ? (
        <Link {...at.settings("otterflo-cloud")} className="shrink-0 text-xs font-medium text-primary">
          Link this server
        </Link>
      ) : null}
    </div>
  );
}
