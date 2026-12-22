import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { PLATFORM_GLYPHS } from "@/features/plugins/provider-glyphs";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { answerersFor, categoryPageFrom, mockState, overviewFrom, platform, waveOneState, ALEX } from "./__tests__/fixtures";
import { lookupKeys } from "./api";
import { AnsweredByList } from "./answered-by-menu";
import { CapCard } from "./cap-card";
import { LookupCategoryCard } from "./category-card";
import { CategoryIcon, CategoryTile } from "./category-icons";
import { LookupCategoryView } from "./category-page";
import { LookupsFrame, LOOKUPS_CRUMB, PLUGINS_CRUMB } from "./lookup-bits";
import { LookupsView } from "./lookups-page";
import { overviewWithLookup, pageWithCategoryOn, pageWithLookup, pageWithTeam, withCategoryOn, type LookupsTab } from "./model";
import { PlatformLogo } from "./platform-logos";
import type { LookupCategoryPage, LookupsOverview } from "./types";

/*
 * Development only (`/dev/lookups`): P9 to P11 and Discover's compact card in every state, on the
 * fixtures, for review and screenshots. Switches work in memory. `?only=<section id>` shows one.
 */

const WORKSPACE_ID = "dev-lookups";
const ACTIVE: ActiveWorkspace = {
  me: { user: { id: ALEX.userId, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: WORKSPACE_ID } as never,
  workspace: { id: WORKSPACE_ID, name: "Acme Studio", slug: "acme-studio", role: "owner", logo: null, color: null } as never,
};

function Section({ id, title, width = 1100, children }: { id: string; title: string; width?: number; children: ReactNode }) {
  const only = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("only") : null;
  if (only && only !== id) return null;
  return (
    <section id={id} className="flex flex-col gap-2">
      <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
      <div data-shot={id} className="flex overflow-hidden rounded-lg border border-border bg-background" style={{ width }}>
        {children}
      </div>
    </section>
  );
}

function P9({ initial, tab: firstTab = "all", query: firstQuery = "", canManage = true, owner = true }: { initial: LookupsOverview; tab?: LookupsTab; query?: string; canManage?: boolean; owner?: boolean }) {
  const [overview, setOverview] = useState(initial);
  const [tab, setTab] = useState<LookupsTab>(firstTab);
  const [query, setQuery] = useState(firstQuery);
  return (
    <div className="flex h-[1000px] min-w-0 flex-1 flex-col">
      <LookupsFrame crumbs={[PLUGINS_CRUMB, { label: "Lookups" }]}>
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
      </LookupsFrame>
    </div>
  );
}

function P10({ initial, canManage = true, menuOpenFor = null, highlight = null, height = 1040 }: { initial: LookupCategoryPage; canManage?: boolean; menuOpenFor?: string | null; highlight?: string | null; height?: number }) {
  const [page, setPage] = useState(initial);
  const queryClient = useQueryClient();
  useState(() => {
    for (const row of initial.lookups) queryClient.setQueryData(lookupKeys.answerers(WORKSPACE_ID, row.id), answerersFor(row.id));
  });
  return (
    <div className="flex min-w-0 flex-1 flex-col" style={{ height }}>
      <LookupsFrame crumbs={[PLUGINS_CRUMB, LOOKUPS_CRUMB, { label: page.category.title }]} narrow>
        <LookupCategoryView
          workspaceId={WORKSPACE_ID}
          page={page}
          canManage={canManage}
          highlight={highlight}
          menuOpenFor={menuOpenFor}
          onCategory={(on) => setPage((now) => pageWithCategoryOn(now, on, ALEX))}
          onLookup={(lookup, on) => setPage((now) => pageWithLookup(now, lookup, { on }))}
          onAnswer={(lookup, answerer) => setPage((now) => pageWithLookup(now, lookup, { answeredBy: answerer ? { ...answerer, setBy: ALEX } : null }))}
          onTeam={(teamId, on) => setPage((now) => pageWithTeam(now, teamId, on))}
          onNewFolders={(on) => setPage((now) => ({ ...now, newTeamFoldersOn: on }))}
        />
      </LookupsFrame>
    </div>
  );
}

export function LookupsGallery() {
  const mock = overviewFrom(mockState());
  const waveOne = overviewFrom(waveOneState());
  const notLinked: LookupsOverview = { ...waveOne, backend: { kind: "none", ready: false, reason: "not_linked", canLink: true } };
  const planLimit: LookupsOverview = { ...mock, backend: { kind: "cloud", ready: false, reason: "plan_limit", canLink: false }, cap: { ...mock.cap, monthlyCapCents: null } };
  const nearCap: LookupsOverview = { ...overviewWithLookup(mock, "ai_visibility", true), cap: { ...mock.cap, monthlyCapCents: 1200 } };
  const social = categoryPageFrom(mockState(), "social")!;
  const government = categoryPageFrom(mockState(), "government")!;
  const travel = categoryPageFrom(mockState(), "travel")!;
  const leadGenWaveOne = categoryPageFrom(waveOneState(), "lead_gen")!;
  const searchWaveOne = categoryPageFrom(waveOneState(), "search_seo")!;
  const glyphs = Object.keys(PLATFORM_GLYPHS).filter((id) => id !== "github" && id !== "postgres");

  return (
    <ActiveWorkspaceContext.Provider value={ACTIVE}>
      <div className="flex min-h-svh flex-col gap-10 bg-muted/40 px-8 py-8">
        <Section id="p9" title="P9 · Lookups: a box per category, active or inactive (as the mock)">
          <P9 initial={mock} />
        </Section>
        <Section id="p9-off" title="P9 · the Off tab">
          <P9 initial={mock} tab="off" />
        </Section>
        <Section id="p9-search" title="P9 · a search: “instagram”">
          <P9 initial={mock} query="instagram" />
        </Section>
        <Section id="p9-wave-one" title="P9 · today's build: only the first supplier's lookups, the rest Coming soon">
          <P9 initial={waveOne} />
        </Section>
        <Section id="p9-member" title="P9 · a member: no Change cap, no Turn on">
          <P9 initial={mock} canManage={false} owner={false} />
        </Section>
        <Section id="p9-not-linked" title="P9 · no lookup service (not linked)">
          <P9 initial={notLinked} />
        </Section>
        <Section id="p9-plan-limit" title="P9 · allowance used up, no cap">
          <P9 initial={planLimit} />
        </Section>
        <Section id="cap" title="Cap card: near the cap, over it" width={900}>
          <div className="flex flex-1 flex-col gap-3 p-4">
            <CapCard cap={nearCap.cap} onChange={() => undefined} />
            <CapCard cap={{ ...mock.cap, monthlyCapCents: 1000 }} onChange={() => undefined} />
          </div>
        </Section>
        <Section id="p10" title="P10 · a category opened: Social media">
          <P10 initial={social} />
        </Section>
        <Section id="p10-prices" title="P10 · prices with a range: usually, from and up to (Travel)">
          <P10 initial={travel} height={820} />
        </Section>
        <Section id="p11" title="P11 · a lookup off: what answers instead (menu open)">
          <P10 initial={social} menuOpenFor="social_search" height={1100} />
        </Section>
        <Section id="p10-off" title="P10 · a category that is off: Government data">
          <P10 initial={government} height={760} />
        </Section>
        <Section id="p10-wave-one" title="P10 · Lead gen today: Coming soon rows, a member's view">
          <P10 initial={leadGenWaveOne} canManage={false} height={900} />
        </Section>
        <Section id="p10-highlight" title="P10 · Search & SEO with ?lookup=web_answer">
          <P10 initial={searchWaveOne} highlight="web_answer" height={1000} />
        </Section>
        <Section id="p11-menu" title="P11 · the menu alone, nothing connected that can answer" width={380}>
          <div className="p-2.5">
            <AnsweredByList title="Look up a company" current={null} answerers={{ suggested: [], others: [], connectProviders: ["hubspot"] }} onPick={() => undefined} onConnect={() => undefined} />
          </div>
        </Section>
        <Section id="discover" title="P12 · Discover's compact cards (LookupCategoryCard compact)" width={830}>
          <ul className="grid flex-1 grid-cols-3 gap-3 p-4">
            {mock.categories.slice(0, 5).map((category) => (
              <li key={category.id} className="flex">
                <LookupCategoryCard category={category} compact className="flex-1" onTurnOn={() => undefined} />
              </li>
            ))}
            <li className="flex">
              <LookupCategoryCard category={mock.categories.find((one) => one.id === "government")!} compact className="flex-1" onTurnOn={() => undefined} />
            </li>
            <li className="flex">
              <LookupCategoryCard category={waveOne.categories.find((one) => one.id === "travel")!} compact className="flex-1" />
            </li>
          </ul>
        </Section>
        <Section id="icons" title="Category icons: active, off; 32 / 40 / 48 tiles" width={900}>
          <div className="flex flex-1 flex-col gap-4 p-4">
            {(["sm", "md", "lg"] as const).map((size) => (
              <div key={size} className="flex items-center gap-3">
                {mock.categories.map((category) => (
                  <CategoryTile key={category.id} category={category.id} size={size} />
                ))}
                <CategoryTile category="government" off size={size} />
              </div>
            ))}
            <div className="flex items-center gap-3">
              {mock.categories.map((category) => (
                <CategoryIcon key={category.id} category={category.id} size={16} strokeWidth={1.8} />
              ))}
            </div>
          </div>
        </Section>
        <Section id="platforms" title="Platform logos at 18, 16 and 14" width={900}>
          <div className="grid flex-1 grid-cols-3 gap-x-6 gap-y-2 p-4">
            {glyphs.map((id) => (
              <div key={id} className="flex items-center gap-2 text-xs">
                <PlatformLogo platform={platform(id)} size={18} />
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
