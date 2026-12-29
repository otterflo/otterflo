import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ConnectCards } from "@otterflo/ui/components/connect-card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { ListRow } from "@otterflo/ui/components/list-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { ZoomInAreaIcon } from "@otterflo/ui/lib/icons";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { lookupsQuery } from "@/features/lookups/api";
import { backendWords } from "@/features/lookups/empty-states";
import { lookupsCount } from "@/features/lookups/format";
import { navCount, searchLookups } from "@/features/lookups/model";
import { lookupsAt } from "@/features/lookups/routes";
import { LoadingRows } from "@/features/tools/loading-rows";
import { catalogQuery, connectedQuery } from "../api";
import { useConnecting } from "../connecting";
import { mcpServersQuery } from "../custom/api";
import { CustomServerCard } from "../custom/custom-rows";
import { LocalServersGroup } from "../custom/local/local-group";
import { serverMatches } from "../custom/tools";
import { serverNotLinked } from "../format";
import { entryOffer } from "../home";
import type { CatalogEntry } from "../types";
import { AppCard } from "./app-card";
import { cardState, categoryInfo, type DiscoverCategory, type DiscoverSort, discoverApps, popularApps } from "./marketplace";
import { Notice } from "./page-bits";
import { AskForAppDialog } from "./request-app-dialog";
import { discoverAt } from "./routes";
import type { Suggestion } from "./suggestions";
import { SuggestionsBox } from "./suggestions-box";

/** How many apps are drawn before "Show all": a server linked to Otterflo Cloud can have thousands. */
const APPS_SHOWN = 60;

/**
 * Every app there is. What is worth connecting now and what is popular here come first, then what the
 * workspace added itself and the built-in lookups, then all the apps. A category or a search leaves only
 * what it is about.
 */
export function AllApps({
  query,
  category,
  onCategory,
  onClearQuery,
  onRequest,
}: {
  query: string;
  category: DiscoverCategory;
  onCategory: (category: DiscoverCategory) => void;
  onClearQuery: () => void;
  /** Asks for an app that isn't here. Null where nobody would read it. */
  onRequest: (() => void) | null;
}) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const catalog = useQuery(catalogQuery(workspace.id));
  const connected = useQuery(connectedQuery(workspace.id)).data;
  // An older server without custom plugins answers 404: none.
  const servers = useQuery({ ...mcpServersQuery(workspace.id), retry: false }).data ?? [];
  const lookups = useQuery({ ...lookupsQuery(workspace.id), retry: false });
  const [sort, setSort] = useState<DiscoverSort>("popular");
  const [every, setEvery] = useState(false);
  const [asking, setAsking] = useState<CatalogEntry | null>(null);
  const { start, dialogs } = useConnecting();

  const rows = useMemo(() => new Map((connected ?? []).map((row) => [row.provider, row])), [connected]);
  const searching = query.trim().length > 0;
  const whole = category === "all" && !searching;
  const popular = whole ? popularApps(catalog.data) : [];
  // What stands in "Popular" isn't there a second time, unless the list goes by name.
  const leavesOut = new Set(sort === "popular" ? popular.map((entry) => entry.provider) : []);
  const apps = discoverApps(catalog.data?.entries ?? [], { category, query, sort, popular: catalog.data?.popular }).filter((entry) => !leavesOut.has(entry.provider));
  const shownServers = category === "all" ? servers.filter((server) => serverMatches(server, query)) : [];
  const foundLookups = searching && lookups.data ? searchLookups(lookups.data, query).lookups.length : 0;
  const lookupsStand = category === "all" && (searching ? foundLookups > 0 : true);

  const act = (entry: CatalogEntry) => {
    const offer = entryOffer(entry, workspace.role, catalog.data?.cloud);
    if (offer.kind === "ask") setAsking(entry);
    // Somebody asked for it: its page says who and for which folder, and the dialog starts from there.
    else if (offer.kind === "connect" && entry.requested?.open) void navigate({ ...discoverAt.app(entry.provider), search: { connect: 1 } });
    else if (offer.kind === "connect") start(entry);
  };
  const take = ({ entry, own, act: { kind } }: Suggestion) => {
    if (kind === "link") void navigate(at.settings("otterflo-cloud"));
    else if (own) start(entry, { owner: "me", only: "me" });
    else act(entry);
  };
  const cards = (entries: readonly CatalogEntry[], label: string) => (
    <ConnectCards wide aria-label={label} className="pt-2.5">
      {entries.map((entry) => (
        <AppCard key={entry.provider} entry={entry} row={rows.get(entry.provider)} state={cardState(entry, rows.get(entry.provider), entryOffer(entry, workspace.role, catalog.data?.cloud))} onAct={() => act(entry)} />
      ))}
    </ConnectCards>
  );

  const title = category !== "all" ? categoryInfo(category).title : searching ? "Apps" : popular.length && sort === "popular" ? "More apps" : "All apps";
  const nothing = catalog.isSuccess && apps.length === 0 && popular.length === 0 && shownServers.length === 0 && foundLookups === 0;

  return (
    <>
      {whole && catalog.data ? <SuggestionsBox catalog={catalog.data} onAct={take} /> : null}
      {serverNotLinked(catalog.data) ? <NotLinked canLink={!!catalog.data?.cloud.canLink} /> : null}
      {popular.length ? (
        <section aria-label={`Popular in ${workspace.name}`} className="pt-6">
          <SectionTitle>Popular in {workspace.name}</SectionTitle>
          {cards(popular, `Popular in ${workspace.name}`)}
        </section>
      ) : null}
      {shownServers.length ? (
        <section aria-label="Custom plugins" className="pt-6">
          <SectionTitle>Custom plugins</SectionTitle>
          <ConnectCards wide aria-label="Custom plugins" className="pt-2.5">
            {shownServers.map((server) => (
              <CustomServerCard key={server.id} server={server} />
            ))}
          </ConnectCards>
        </section>
      ) : null}
      {/* In the desktop app alone. */}
      {whole ? <LocalServersGroup className="pt-6" /> : null}
      {lookupsStand && !(searching && !lookups.data) ? (
        <section aria-label="Built-in Lookups" className="pt-4">
          <ListRow
            divided={false}
            picture={
              <span className="flex size-7 items-center justify-center rounded-[7px] bg-chip text-foreground">
                <IconSlot icon={ZoomInAreaIcon} size={16} />
              </span>
            }
            title="Built-in Lookups"
            note={lookupsNote(lookups, searching ? foundLookups : null)}
            render={<Link {...lookupsAt.page()} search={searching ? { q: query.trim() } : {}} />}
          />
        </section>
      ) : null}
      {catalog.isPending ? (
        <LoadingRows label="Loading the apps" className="pt-8" />
      ) : catalog.isError && !catalog.data ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 pt-8 text-sm text-muted-foreground">
          Can’t load the apps.
          <Button size="sm" variant="outline" onClick={() => void catalog.refetch()}>
            Try again
          </Button>
        </div>
      ) : nothing ? (
        <NothingFound category={category} searching={searching} onCategory={onCategory} onClear={onClearQuery} onRequest={onRequest} />
      ) : apps.length ? (
        <section aria-label={title} className="pt-6">
          <SectionTitle action={<SortChoice value={sort} onChange={setSort} hasPopular={popular.length > 0} />}>{title}</SectionTitle>
          {cards(every ? apps : apps.slice(0, APPS_SHOWN), title)}
          {!every && apps.length > APPS_SHOWN ? (
            <Button variant="outline" className="mt-4" onClick={() => setEvery(true)}>
              Show all {apps.length.toLocaleString("en-US")}
            </Button>
          ) : null}
        </section>
      ) : null}
      {asking ? <AskForAppDialog key={asking.provider} entry={asking} open onClose={() => setAsking(null)} /> : null}
      {dialogs}
    </>
  );
}

/** How many lookups agents can use, or how many the search finds. */
function lookupsNote(lookups: { isError: boolean; data?: Parameters<typeof navCount>[0] & { backend: Parameters<typeof backendWords>[0] } }, found: number | null): string[] {
  if (found !== null) return [`${lookupsCount(found)} found`];
  if (lookups.isError) return ["Not available on this server yet"];
  if (!lookups.data) return ["No account needed, paid per call"];
  const off = backendWords(lookups.data.backend);
  return off ? [off.title] : [lookupsCount(navCount(lookups.data)), "No account needed, paid per call"];
}

/** The order of the list. While nothing is popular here it is by name either way, with nothing to choose. */
function SortChoice({ value, onChange, hasPopular }: { value: DiscoverSort; onChange: (next: DiscoverSort) => void; hasPopular: boolean }) {
  if (!hasPopular) return null;
  const words = value === "name" ? "By name" : "Popular first";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<ChoiceButton variant="ghost" aria-label={`Order: ${words}`} />}>{words}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuRadioGroup value={value} onValueChange={(next: DiscoverSort) => onChange(next)}>
          <DropdownMenuRadioItem value="popular" closeOnClick>
            Popular first
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="name" closeOnClick>
            By name
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NothingFound({
  category,
  searching,
  onCategory,
  onClear,
  onRequest,
}: {
  category: DiscoverCategory;
  searching: boolean;
  onCategory: (category: DiscoverCategory) => void;
  onClear: () => void;
  onRequest: (() => void) | null;
}) {
  const inCategory = category !== "all";
  const { title } = categoryInfo(category);
  let words = "No apps here yet";
  if (searching) words = inCategory ? `No app like that in ${title}` : "No app like that here";
  else if (inCategory) words = `No apps in ${title} yet`;
  let clear: ReactNode = null;
  if (inCategory) clear = <Button variant="outline" size="page" onClick={() => onCategory("all")}>{searching ? "Search all categories" : "Show all categories"}</Button>;
  else if (searching) clear = <Button variant="outline" size="page" onClick={onClear}>Clear search</Button>;
  return (
    <EmptyState
      title={words}
      note={onRequest ? undefined : "A tool with an MCP server can still come in, as a custom plugin."}
      action={
        <>
          {clear}
          {onRequest ? (
            <Button variant="outline" size="page" onClick={onRequest}>
              Request an app
            </Button>
          ) : (
            <Link {...at.newCustomPlugin()} className={buttonVariants({ variant: "outline", size: "page" })}>
              Add a custom plugin
            </Link>
          )}
        </>
      }
      className="flex-none pt-24"
    />
  );
}

/** While the server isn't linked, most apps wait for it. */
function NotLinked({ canLink }: { canLink: boolean }) {
  return (
    <Notice
      action={
        canLink ? (
          <Link {...at.settings("otterflo-cloud")} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Link this server
          </Link>
        ) : null
      }
    >
      {canLink ? "Link this server to Otterflo Cloud to connect these apps." : "A server admin can link this server to Otterflo Cloud to connect these apps."}
    </Notice>
  );
}
