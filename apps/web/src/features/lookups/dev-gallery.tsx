import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ConnectCards } from "@otterflo/ui/components/connect-card";
import { PageBody } from "@otterflo/ui/components/page-body";
import { PLATFORM_GLYPHS } from "@/features/plugins/provider-glyphs";
import { ToolPage } from "@/features/tools/tool-page";
import { queryKeys } from "@/lib/api/queries";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { View } from "@/lib/theme/view";
import { answerersFor, categoryPageFrom, mockState, overviewFrom, platform, TEAM_FOLDERS, waveOneState, ALEX } from "./__tests__/fixtures";
import { lookupKeys } from "./api";
import { CapLine } from "./cap-line";
import { LookupCategoryCard } from "./category-card";
import { CategoryIcon, CategoryTile } from "./category-icons";
import { LookupCategoryView } from "./category-page";
import { LOOKUPS, TO_LOOKUPS } from "./lookup-bits";
import { LookupsView } from "./lookups-page";
import { NOBODY, OTTERFLO, overviewWithLookup, pageWithCategoryOn, pageWithLookup, pageWithTeam, withCategoryOn, type LookupsTab } from "./model";
import { PlatformLogo } from "./platform-logos";
import type { LookupCategoryPage, LookupsOverview } from "./types";

/*
 * Development only (`/dev/lookups`): Built-in Lookups and its categories in every state, on the fixtures,
 * for review and screenshots. Switches work in memory. `?only=<section id>` shows one, `?view=detailed`
 * shows them with More detail.
 */

const WORKSPACE_ID = "dev-lookups";
const asked = (name: string) => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(name));
const active = (view: View): ActiveWorkspace => ({
  me: { user: { id: ALEX.userId, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: WORKSPACE_ID, view } as never,
  workspace: { id: WORKSPACE_ID, name: "Acme Studio", slug: "acme-studio", role: "owner", logo: null, color: null } as never,
});

function Section({ id, title, width = 1100, children }: { id: string; title: string; width?: number; children: ReactNode }) {
  const only = asked("only");
  if (only && only !== id) return null;
  return (
    <section id={id} className="flex flex-col gap-2">
      <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
      <div data-shot={id} className="flex max-w-full overflow-hidden rounded-lg border border-line-raised bg-background" style={{ width }}>
        {children}
      </div>
    </section>
  );
}

function List({ initial, tab: firstTab = "all", query: firstQuery = "", canManage = true, owner = true }: { initial: LookupsOverview; tab?: LookupsTab; query?: string; canManage?: boolean; owner?: boolean }) {
  const [overview, setOverview] = useState(initial);
  const [tab, setTab] = useState<LookupsTab>(firstTab);
  const [query, setQuery] = useState(firstQuery);
  return (
    <div className="flex h-[720px] min-w-0 flex-1 flex-col">
      <ToolPage places={[LOOKUPS]}>
        <PageBody width="list">
          <LookupsView
            overview={overview}
            tab={tab}
            query={query}
            canManage={canManage}
            onTab={setTab}
            onQuery={setQuery}
            onChangeCap={owner ? () => setOverview((now) => ({ ...now, cap: { ...now.cap, monthlyCapCents: now.cap.monthlyCapCents === null ? 5000 : null } })) : undefined}
            onTurnOn={(category) => setOverview((now) => withCategoryOn(now, category.id, true, ALEX))}
          />
        </PageBody>
      </ToolPage>
    </div>
  );
}

function Category({ initial, canManage = true, menuOpenFor = null, highlight = null, height = 1040 }: { initial: LookupCategoryPage; canManage?: boolean; menuOpenFor?: string | null; highlight?: string | null; height?: number }) {
  const [page, setPage] = useState(initial);
  const queryClient = useQueryClient();
  useState(() => {
    for (const row of initial.lookups) queryClient.setQueryData(lookupKeys.answerers(WORKSPACE_ID, row.id), answerersFor(row.id));
    queryClient.setQueryData(queryKeys.teams(WORKSPACE_ID), TEAM_FOLDERS);
  });
  return (
    <div className="flex min-w-0 flex-1 flex-col" style={{ height }}>
      <ToolPage places={[TO_LOOKUPS, { icon: <CategoryIcon category={page.category.id} size={16} />, label: page.category.title }]}>
        <PageBody>
          <LookupCategoryView
            workspaceId={WORKSPACE_ID}
            page={page}
            canManage={canManage}
            highlight={highlight}
            menuOpenFor={menuOpenFor}
            onCategory={(on) => setPage((now) => pageWithCategoryOn(now, on, ALEX))}
            onLookup={(lookup, on) => setPage((now) => pageWithLookup(now, lookup, { on }))}
            onAnswer={(lookup, answer) =>
              setPage((now) =>
                pageWithLookup(now, lookup, answer === OTTERFLO ? { on: true } : { on: false, answeredBy: answer === NOBODY ? null : { ...answer, setBy: ALEX } }),
              )
            }
            onTeam={(teamId, on) => setPage((now) => pageWithTeam(now, teamId, on))}
            onNewFolders={(on) => setPage((now) => ({ ...now, newTeamFoldersOn: on }))}
          />
        </PageBody>
      </ToolPage>
    </div>
  );
}

export function LookupsGallery() {
  const full = overviewFrom(mockState());
  const waveOne = overviewFrom(waveOneState());
  const notLinked: LookupsOverview = { ...waveOne, backend: { kind: "none", ready: false, reason: "not_linked", canLink: true } };
  const planLimit: LookupsOverview = { ...full, backend: { kind: "cloud", ready: false, reason: "plan_limit", canLink: false }, cap: { ...full.cap, monthlyCapCents: null } };
  const { cap, resetsAt } = overviewWithLookup(full, "ai_visibility", true);
  const social = categoryPageFrom(mockState(), "social")!;
  const glyphs = Object.keys(PLATFORM_GLYPHS).filter((id) => id !== "github" && id !== "postgres");
  const change = () => undefined;

  return (
    <ActiveWorkspaceContext.Provider value={active(asked("view") === "detailed" ? "detailed" : "simple")}>
      <div className="flex min-h-svh flex-col gap-10 bg-muted/40 px-8 py-8">
        <Section id="list" title="All of them, by category">
          <List initial={full} />
        </Section>
        <Section id="off" title="What is off">
          <List initial={full} tab="off" />
        </Section>
        <Section id="search" title="A search: “profile”">
          <List initial={full} query="profile" />
        </Section>
        <Section id="no-match" title="A search that finds nothing">
          <List initial={full} query="qqq" />
        </Section>
        <Section id="wave-one" title="A server with ten lookups, the rest still to come">
          <List initial={waveOne} />
        </Section>
        <Section id="member" title="A member: nothing to change">
          <List initial={full} canManage={false} owner={false} />
        </Section>
        <Section id="not-linked" title="No lookup service">
          <List initial={notLinked} />
        </Section>
        <Section id="plan-limit" title="The allowance is used up, no cap">
          <List initial={planLimit} />
        </Section>
        <Section id="cap" title="The cap: nothing spent, some, near it, at it, none" width={700}>
          <div className="flex min-w-0 flex-1 flex-col gap-4 p-5">
            <CapLine cap={{ monthlyCapCents: 2000, spentCents: 0, calls: 0 }} resetsAt={resetsAt} onChange={change} />
            <CapLine cap={cap} resetsAt={resetsAt} onChange={change} />
            <CapLine cap={{ ...cap, monthlyCapCents: 1300 }} resetsAt={resetsAt} onChange={change} />
            <CapLine cap={{ ...cap, monthlyCapCents: 1000 }} resetsAt={resetsAt} onChange={change} />
            <CapLine cap={{ ...cap, monthlyCapCents: null }} resetsAt={resetsAt} onChange={change} />
          </div>
        </Section>
        <Section id="category" title="A category: Social media">
          <Category initial={social} />
        </Section>
        <Section id="prices" title="Prices with a range: usually, from and up to (Travel)">
          <Category initial={categoryPageFrom(mockState(), "travel")!} height={620} />
        </Section>
        <Section id="answers" title="Who answers a lookup, the menu open">
          <Category initial={social} menuOpenFor="social_search" />
        </Section>
        <Section id="category-off" title="A category that is off: Government data">
          <Category initial={categoryPageFrom(mockState(), "government")!} height={520} />
        </Section>
        <Section id="category-soon" title="Lookups that are still to come, for a member">
          <Category initial={categoryPageFrom(waveOneState(), "lead_gen")!} canManage={false} height={900} />
        </Section>
        <Section id="highlight" title="Search & SEO with ?lookup=web_answer">
          <Category initial={categoryPageFrom(waveOneState(), "search_seo")!} highlight="web_answer" height={700} />
        </Section>
        <Section id="cards" title="The cards among apps: on, off, still to come" width={830}>
          <ConnectCards wide aria-label="Categories" className="flex-1 p-6">
            {full.categories.slice(0, 5).map((category) => (
              <LookupCategoryCard key={category.id} category={category} compact onTurnOn={change} />
            ))}
            <LookupCategoryCard category={full.categories.find((one) => one.id === "government")!} compact onTurnOn={change} />
            <LookupCategoryCard category={waveOne.categories.find((one) => one.id === "travel")!} compact />
          </ConnectCards>
        </Section>
        <Section id="icons" title="Category icons: on, off; 34 and 56, and 16 alone" width={900}>
          <div className="flex flex-1 flex-col gap-4 p-4">
            {[34, 56].map((size) => (
              <div key={size} className="flex items-center gap-3">
                {full.categories.map((category) => (
                  <CategoryTile key={category.id} category={category.id} size={size} />
                ))}
                <CategoryTile category="government" off size={size} />
              </div>
            ))}
            <div className="flex items-center gap-3">
              {full.categories.map((category) => (
                <CategoryIcon key={category.id} category={category.id} size={16} strokeWidth={1.8} />
              ))}
            </div>
          </div>
        </Section>
        <Section id="platforms" title="The sites' logos at 16 and 14" width={900}>
          <div className="grid flex-1 grid-cols-3 gap-x-6 gap-y-2 p-4">
            {glyphs.map((id) => (
              <div key={id} className="flex items-center gap-2 text-xs">
                <PlatformLogo platform={platform(id)} size={16} />
                <PlatformLogo platform={platform(id)} size={14} />
                <span className="text-muted-foreground">{platform(id).name}</span>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </ActiveWorkspaceContext.Provider>
  );
}
