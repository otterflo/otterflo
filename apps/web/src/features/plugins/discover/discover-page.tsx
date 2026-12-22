import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Add01Icon, ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { CloudBanners } from "@/features/cloud/banners";
import { catalogQuery, connectedQuery } from "../api";
import { mcpServersQuery } from "../custom/api";
import { CustomServerCard } from "../custom/custom-rows";
import { LocalServersGroup } from "../custom/local/local-group";
import { serverMatches } from "../custom/tools";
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
import { BrowseHeader, CardSkeletons, cardGrid, DiscoverBody, PluginsCrumbs, SearchField, sectionTitle, TabLink, TabsRow } from "./page-bits";
import { type DiscoverSearch, discoverAt } from "./routes";

/**
 * The Plugins page (P16; Discover until 2026-12-19, P12 and P15; contracts/lookups.md, "Discover"):
 * the Plugins section's main page, at `/plugins`. The built-in lookups and the apps the team
 * connects, by category, with Popular and a search; the Connected tab says who signs in, where, and
 * what needs attention.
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
  // The workspace's custom plugins (P21, P22); an older server without them answers 404: none.
  const custom = useQuery({ ...mcpServersQuery(workspace.id), retry: false });
  const servers = custom.data ?? [];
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
  const shownServers = servers.filter((server) => serverMatches(server, query));
  const go = (next: Partial<DiscoverSearch>) =>
    void navigate({ ...discoverAt.discover(), search: (previous: DiscoverSearch) => ({ ...previous, ...next }), replace: true });

  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PluginsCrumbs />
      <DiscoverBody>
        <BrowseHeader title="Plugins" description="The apps your team has connected, and every app you can add. Agents use them under your rules." action={<AddCustomPlugin />} />
        <TabsRow>
          <TabLink label="All" count={entries.length + servers.length} selected={tab === "all"} onSelect={() => go({ tab: undefined })} />
          <TabLink label="Connected" count={connected.isPending ? null : rows.length + servers.length} selected={tab === "connected"} onSelect={() => go({ tab: "connected" })} />
          <SearchField
            label={tab === "connected" ? "Search connected apps" : "Search apps"}
            placeholder={tab === "connected" ? "Search connected apps" : `Search ${entries.length.toLocaleString("en-US")} apps`}
            value={query}
            onChange={setQuery}
          />
        </TabsRow>
        <CloudBanners place="plugins" />
        {tab === "connected" ? (
          <ConnectedTab rows={shownRows} servers={shownServers} entries={entries} loading={connected.isPending} error={connected.isError} searching={query.trim().length > 0} onRetry={() => void connected.refetch()} />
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
              {category === "all" && shownServers.length > 0 ? (
                <section aria-label="Custom plugins" className="flex min-w-0 flex-col gap-3">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h2 className={sectionTitle}>Custom plugins</h2>
                    <span className="flex-1 text-[12px] leading-4 text-muted-foreground">MCP servers {workspace.name} added</span>
                  </div>
                  <div className={cardGrid}>
                    {shownServers.map((server) => (
                      <CustomServerCard key={server.id} server={server} />
                    ))}
                  </div>
                </section>
              ) : null}
              {/* On this computer: the desktop app's local MCP servers (nothing outside the desktop app). */}
              {category === "all" && !query.trim() ? <LocalServersGroup /> : null}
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

/**
 * Add a custom plugin (P16, P21): the Plugins page's button, opening the add page the side panel's
 * row opens. Catalog apps connect from their own pages' Connect.
 */
function AddCustomPlugin() {
  return (
    <Link {...at.newCustomPlugin()} className={buttonVariants()}>
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2.2} data-icon="inline-start" />
      Add a custom plugin
    </Link>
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
