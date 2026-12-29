import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { ConnectCards } from "@otterflo/ui/components/connect-card";
import { ListRow } from "@otterflo/ui/components/list-row";
import { PageBody } from "@otterflo/ui/components/page-body";
import { PageTitle, SectionTitle } from "@otterflo/ui/components/page-title";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { FindField } from "@/features/plugins/discover/page-bits";
import { canManageWorkspace } from "@/features/settings/permissions";
import { DidNotLoad, ToolPage } from "@/features/tools/tool-page";
import { useFind } from "@/features/tools/use-find";
import { lookupsQuery, useLookupSettings, useSetCategory } from "./api";
import { CapDialog } from "./cap-dialog";
import { CapLine } from "./cap-line";
import { LookupCategoryCard } from "./category-card";
import { CategoryTile } from "./category-icons";
import { BackendNotice, NoMatch, NothingOff } from "./empty-states";
import { countLabel, lookupsCount } from "./format";
import { LookupMark, LOOKUPS } from "./lookup-bits";
import { isOff, offLookups, searchLookups, navCount, type LookupsTab } from "./model";
import { lookupsAt, type LookupsSearch } from "./routes";
import type { LookupCategory, LookupListItem, LookupsOverview } from "./types";

/**
 * Built-in Lookups: what agents can look up without anyone connecting an account, by category, and what it
 * costs this month. Everyone sees all of it. Owners and admins turn categories on, owners change the cap.
 */
export function LookupsPage() {
  const { workspace, me } = useActiveWorkspace();
  const search = useSearch({ strict: false }) as LookupsSearch;
  const navigate = useNavigate();
  const overview = useQuery(lookupsQuery(workspace.id));
  const settings = useLookupSettings(workspace.id);
  const setCategory = useSetCategory(workspace.id, { userId: me.user.id, name: me.user.name ?? "" });
  const [capOpen, setCapOpen] = useState(false);
  const tab: LookupsTab = search.tab === "off" ? "off" : "all";
  const go = (next: LookupsSearch) => void navigate({ to: ".", search: (previous: LookupsSearch) => ({ ...previous, ...next }), replace: true });
  const [query, setQuery] = useFind(search.q, (text) => go({ q: text || undefined }));

  return (
    <ToolPage places={[LOOKUPS]}>
      {overview.data ? (
        <PageBody width="list">
          <LookupsView
            overview={overview.data}
            tab={tab}
            query={query}
            canManage={overview.data.canManage ?? canManageWorkspace(workspace.role)}
            onTab={(next) => go({ tab: next === "off" ? "off" : undefined })}
            onQuery={setQuery}
            onChangeCap={workspace.role === "owner" ? () => setCapOpen(true) : undefined}
            onTurnOn={(category) =>
              setCategory.mutate({ category: category.id, on: true }, { onError: () => toast.error(`Couldn't turn ${category.title} on. Try again.`) })
            }
          />
        </PageBody>
      ) : overview.isError ? (
        <DidNotLoad icon={<CategoryTile category="search_seo" size={56} />} title="Lookups didn’t load" error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <Loading />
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
              // The line under the title says the new cap.
              onSuccess: () => setCapOpen(false),
              onError: (error) => toast.error("Couldn't change the cap", { description: error instanceof Error ? error.message : undefined }),
            },
          )
        }
      />
    </ToolPage>
  );
}

function Head({ count }: { count?: string | null }) {
  return (
    <>
      <PageTitle count={count}>Built-in Lookups</PageTitle>
      <p className="pt-1 text-sm text-muted-foreground">Agents can look things up with these. No account to connect, and you pay per call.</p>
    </>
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

/** What scrolls, on data: tests and the dev gallery render it without a server. */
export function LookupsView({ overview, tab, query, canManage, onTab, onQuery, onChangeCap, onTurnOn }: LookupsViewProps) {
  const found = searchLookups(overview, query);
  const searching = query.trim().length > 0;
  const categories = new Map(overview.categories.map((category) => [category.id, category]));
  const allOff = offLookups(overview);
  const off = allOff.filter((lookup) => !searching || found.lookups.some((match) => match.id === lookup.id));
  const nothing = searching && (tab === "all" ? found.categories.length === 0 : off.length === 0);

  return (
    <>
      <Head count={tab === "all" ? lookupsCount(navCount(overview)) : `${countLabel(allOff.length)} off`} />
      <CapLine cap={overview.cap} resetsAt={overview.resetsAt} onChange={onChangeCap} className="pt-1.5" />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-5">
        <Segmented
          label="What shows"
          value={tab}
          onChange={onTab}
          items={[
            { value: "all", label: "All" },
            { value: "off", label: "Off" },
          ]}
        />
        <FindField label="Search lookups" placeholder="Search lookups" value={query} onChange={onQuery} />
      </div>
      <BackendNotice backend={overview.backend} className="mt-5" />
      {nothing ? (
        <NoMatch query={query} onClear={() => onQuery("")} />
      ) : tab === "all" ? (
        <>
          <ConnectCards wide aria-label="Categories" className="pt-6">
            {found.categories.map((category) => (
              <LookupCategoryCard key={category.id} category={category} canManage={canManage} onTurnOn={() => onTurnOn(category)} />
            ))}
          </ConnectCards>
          {found.lookups.length ? (
            <section aria-labelledby="found-lookups" className="pt-7">
              <SectionTitle id="found-lookups" note={countLabel(found.lookups.length)}>
                Lookups
              </SectionTitle>
              <LookupList lookups={found.lookups} categories={categories} />
            </section>
          ) : null}
        </>
      ) : off.length ? (
        <LookupList label="Lookups that are off" lookups={off} categories={categories} className="pt-4" />
      ) : (
        <NothingOff />
      )}
    </>
  );
}

/** Lookups by name, each leading to its place on its category's page. */
function LookupList({ label, lookups, categories, className }: { label?: string; lookups: readonly LookupListItem[]; categories: ReadonlyMap<string, LookupCategory>; className?: string }) {
  return (
    <ul role="list" aria-label={label} className={className}>
      {lookups.map((lookup) => {
        const category = categories.get(lookup.category);
        const off = isOff(lookup, categories);
        const why = !lookup.available ? "Coming soon" : category && !category.on ? "Off with its category" : off ? "Off" : null;
        return (
          <li key={lookup.id}>
            <ListRow
              title={lookup.title}
              picture={<LookupMark id={lookup.id} off={off} />}
              note={[category?.title ?? lookup.category, why]}
              render={<Link {...lookupsAt.category(lookup.category)} search={{ lookup: lookup.id }} />}
            />
          </li>
        );
      })}
    </ul>
  );
}

function Loading() {
  return (
    <PageBody width="list" aria-busy="true" aria-label="Loading the lookups">
      <Head />
      <div className="grid grid-cols-1 gap-x-8 gap-y-3 pt-24 @min-[660px]/page:grid-cols-2 @min-[960px]/page:grid-cols-3">
        {Array.from({ length: 9 }, (_, index) => (
          <div key={index} className="flex h-11 items-center gap-3">
            <Skeleton className="size-[34px] rounded-[9px]" />
            <span className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-2.5 w-2/5" />
              <Skeleton className="h-2 w-1/4" />
            </span>
          </div>
        ))}
      </div>
    </PageBody>
  );
}
