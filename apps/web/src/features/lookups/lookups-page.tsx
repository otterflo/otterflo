import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { ArrowRight01Icon, HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError } from "@/features/settings/settings-page";
import { lookupsQuery, useLookupSettings, useSetCategory } from "./api";
import { CapCard } from "./cap-card";
import { CapDialog } from "./cap-dialog";
import { LookupCategoryCard } from "./category-card";
import { BackendNotice, NoMatch, NothingOff } from "./empty-states";
import { capLabel, countLabel } from "./format";
import { LookupsFrame, PLUGINS_CRUMB } from "./lookup-bits";
import { lookupIcon } from "./lookup-icons";
import { isOff, offLookups, searchLookups, tabCounts, type LookupsTab } from "./model";
import { lookupsAt, type LookupsSearch } from "./routes";
import type { LookupCategory, LookupListItem, LookupsOverview } from "./types";

const GRID = "grid grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3";

/**
 * Lookups (P9; contracts/lookups.md, "Lookups"): a box per category, active or inactive, the
 * monthly cap, All and Off tabs and a search. Members see everything; owners and admins turn
 * categories on; owners change the cap.
 */
export function LookupsPage() {
  const { workspace, me } = useActiveWorkspace();
  const search = useSearch({ strict: false }) as LookupsSearch;
  const navigate = useNavigate();
  const overview = useQuery(lookupsQuery(workspace.id));
  const settings = useLookupSettings(workspace.id);
  const setCategory = useSetCategory(workspace.id, { userId: me.user.id, name: me.user.name ?? "" });
  const [capOpen, setCapOpen] = useState(false);
  const [query, setQuery] = useState(search.q ?? "");
  const tab: LookupsTab = search.tab === "off" ? "off" : "all";
  const canManage = overview.data?.canManage ?? canManageWorkspace(workspace.role);
  const isOwner = workspace.role === "owner";

  const setSearch = (next: LookupsSearch) => void navigate({ to: ".", search: next, replace: true });

  return (
    <LookupsFrame crumbs={[PLUGINS_CRUMB, { label: "Lookups" }]}>
      {overview.isPending ? (
        <LookupsSkeleton />
      ) : overview.isError ? (
        <>
          <LookupsHeader />
          <LoadError error={overview.error} onRetry={() => void overview.refetch()} />
        </>
      ) : (
        <LookupsView
          overview={overview.data}
          tab={tab}
          query={query}
          canManage={canManage}
          onTab={(next) => setSearch({ ...(next === "off" ? { tab: "off" } : {}), ...(query.trim() ? { q: query } : {}) })}
          onQuery={(next) => {
            setQuery(next);
            setSearch({ ...(tab === "off" ? { tab: "off" } : {}), ...(next.trim() ? { q: next } : {}) });
          }}
          onChangeCap={isOwner ? () => setCapOpen(true) : undefined}
          onTurnOn={(category) =>
            setCategory.mutate({ category: category.id, on: true }, { onError: () => toast.error(`Couldn't turn ${category.title} on. Try again.`) })
          }
        />
      )}
      <CapDialog
        open={capOpen}
        monthlyCapCents={overview.data?.cap.monthlyCapCents ?? null}
        saving={settings.isPending}
        onClose={() => setCapOpen(false)}
        onSave={(cents) =>
          settings.mutate(
            { monthlyCapCents: cents },
            {
              onSuccess: () => {
                setCapOpen(false);
                toast.success(cents === null ? "Lookups have no monthly cap." : `Lookups are capped at ${capLabel(cents)} a month.`);
              },
              onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't change the cap."),
            },
          )
        }
      />
    </LookupsFrame>
  );
}

function LookupsHeader() {
  return (
    <header className="flex flex-col gap-1">
      <h1 className="text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground">Lookups</h1>
      <p className="text-sm text-muted-foreground">Built-in lookups agents can use without anyone connecting an account. Open a category to choose its lookups and folders.</p>
    </header>
  );
}

export interface LookupsViewProps {
  overview: LookupsOverview;
  tab: LookupsTab;
  query: string;
  canManage: boolean;
  onTab: (tab: LookupsTab) => void;
  onQuery: (query: string) => void;
  /** Owners only. */
  onChangeCap?: () => void;
  onTurnOn: (category: LookupCategory) => void;
}

/** P9 on data: the screens' part that tests and the dev gallery render. */
export function LookupsView({ overview, tab, query, canManage, onTab, onQuery, onChangeCap, onTurnOn }: LookupsViewProps) {
  const counts = tabCounts(overview);
  const found = searchLookups(overview, query);
  const searching = query.trim().length > 0;
  const categories = new Map(overview.categories.map((category) => [category.id, category]));
  const off = offLookups(overview).filter((lookup) => !searching || found.lookups.some((match) => match.id === lookup.id));

  return (
    <>
      <LookupsHeader />
      <Tabs value={tab} onValueChange={(value) => onTab(value === "off" ? "off" : "all")}>
        <div className="flex h-10 items-center gap-5 border-b border-border">
          <TabsList variant="line" aria-label="Lookups" className="h-10 w-auto gap-5 group-data-horizontal/tabs:h-10 group-data-horizontal/tabs:border-b-0">
            <TabsTrigger value="all" className="gap-1.5 px-0">
              All <span className="text-[13px] font-normal text-muted-foreground tabular-nums">{countLabel(counts.all)}</span>
            </TabsTrigger>
            <TabsTrigger value="off" className="gap-1.5 px-0">
              Off <span className="text-[13px] font-normal text-muted-foreground tabular-nums">{countLabel(counts.off)}</span>
            </TabsTrigger>
          </TabsList>
          <span className="flex-1" />
          <InputGroup className="h-7 w-[260px] max-w-[45%] shrink gap-1.5 rounded-lg px-2">
            <InputGroupAddon>
              <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput type="search" aria-label="Search lookups" placeholder="Search lookups" value={query} onChange={(event) => onQuery(event.target.value)} className="text-[13px]" />
          </InputGroup>
        </div>
      </Tabs>
      <BackendNotice backend={overview.backend} />
      {tab === "all" ? <CapCard cap={overview.cap} onChange={onChangeCap} /> : null}
      {tab === "all" ? (
        searching && !found.categories.length ? (
          <NoMatch query={query} />
        ) : (
          <>
            <ul className={GRID} aria-label="Categories">
              {found.categories.map((category) => (
                <li key={category.id} className="flex">
                  <LookupCategoryCard category={category} canManage={canManage} onTurnOn={() => onTurnOn(category)} className="flex-1" />
                </li>
              ))}
            </ul>
            {searching && found.lookups.length ? <LookupList title="Lookups" lookups={found.lookups} categories={categories} /> : null}
          </>
        )
      ) : off.length ? (
        <LookupList lookups={off} categories={categories} />
      ) : searching ? (
        <NoMatch query={query} />
      ) : (
        <NothingOff />
      )}
    </>
  );
}

/** Lookups in a list (the Off tab, a search's matches), each opening its row on its category's page. */
function LookupList({ title, lookups, categories }: { title?: string; lookups: LookupListItem[]; categories: ReadonlyMap<string, LookupCategory> }) {
  return (
    <section className="flex flex-col gap-2.5" aria-label={title ?? "Lookups that are off"}>
      {title ? <h2 className="text-[15px] leading-[22px] font-semibold text-foreground">{title}</h2> : null}
      <ul className="flex flex-col overflow-clip rounded-[10px] border border-border bg-card">
        {lookups.map((lookup) => {
          const category = categories.get(lookup.category);
          const off = isOff(lookup, categories);
          const why = !lookup.available ? "Coming soon" : category && !category.on ? "Off with its category" : off ? "Off" : "On";
          return (
            <li key={lookup.id} className="border-b border-border last:border-b-0">
              <Link
                {...lookupsAt.category(lookup.category)}
                search={{ lookup: lookup.id }}
                className="flex h-12 items-center gap-2.5 px-3.5 outline-none hover:bg-accent focus-visible:bg-accent"
              >
                <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted">
                  <HugeiconsIcon icon={lookupIcon(lookup.id)} strokeWidth={1.75} className={cn("size-4", off ? "text-muted-foreground" : "text-foreground")} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn("truncate text-sm font-medium", off ? "text-muted-foreground" : "text-foreground")}>{lookup.title}</span>
                  <span className="truncate text-xs text-muted-foreground">{category?.title ?? lookup.category}</span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{why}</span>
                <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function LookupsSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy>
      <LookupsHeader />
      <Skeleton className="h-10 w-full rounded-none" />
      <Skeleton className="h-[100px] rounded-[10px]" />
      <div className={GRID}>
        {Array.from({ length: 9 }, (_, index) => (
          <Skeleton key={index} className="h-[203px] rounded-xl" />
        ))}
      </div>
    </div>
  );
}
