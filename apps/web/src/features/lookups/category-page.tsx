import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { PageBody, ThingHead } from "@otterflo/ui/components/page-body";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { useView } from "@/lib/theme/view";
import { MissingPage } from "@/features/empty/missing-page";
import { canManageWorkspace } from "@/features/settings/permissions";
import { DidNotLoad, ToolPage } from "@/features/tools/tool-page";
import { AnsweredBy } from "./answered-by";
import { lookupCategoryQuery, lookupsQuery, useLookupSettings, useSetCategory, useSetLookup, useSetTeamCategory } from "./api";
import { CategoryIcon, CategoryTile } from "./category-icons";
import { BackendNotice } from "./empty-states";
import { lookupsCount, moneyLabel, offLine, usableLine } from "./format";
import { OnOff, TO_LOOKUPS } from "./lookup-bits";
import { LookupRow } from "./lookup-row";
import { answerChange, lookupsOn, OTTERFLO, type AnswerPick } from "./model";
import { PlatformLogos, PlatformNames } from "./platform-logos";
import { lookupsAt, type LookupCategorySearch } from "./routes";
import { TeamFoldersChoice } from "./team-folders";
import type { LookupBackend, LookupCategoryPage as CategoryPageData } from "./types";

const couldnt = (what: string) => () => toast.error(`Couldn't ${what}. Try again.`);

/**
 * A category of lookups: its switch, the team folders that use it, and each lookup with its price, who answers
 * it and its own switch.
 */
export function LookupCategoryPage() {
  const { workspace, me } = useActiveWorkspace();
  const { category: categoryId = "" } = useParams({ strict: false }) as { category?: string };
  const search = useSearch({ strict: false }) as LookupCategorySearch;
  const page = useQuery(lookupCategoryQuery(workspace.id, categoryId));
  const overview = useQuery(lookupsQuery(workspace.id));
  const actor = { userId: me.user.id, name: me.user.name ?? "" };
  const setCategory = useSetCategory(workspace.id, actor);
  const setLookup = useSetLookup(workspace.id, categoryId);
  const setTeam = useSetTeamCategory(workspace.id, categoryId);
  const settings = useLookupSettings(workspace.id);
  // The list of all of them knows its name already.
  const title = page.data?.category.title ?? overview.data?.categories.find((one) => one.id === categoryId)?.title ?? null;

  const turnCategory = (on: boolean) =>
    setCategory.mutate(
      { category: categoryId, on },
      {
        onError: couldnt(`turn ${title} ${on ? "on" : "off"}`),
        onSuccess: () => {
          if (on) return;
          toast(`${title} is off`, {
            description: "Agents won't see its lookups until it's on again.",
            action: { label: "Undo", onClick: () => setCategory.mutate({ category: categoryId, on: true }, { onError: couldnt(`turn ${title} on`) }) },
          });
        },
      },
    );

  const pick = (lookup: string, answer: AnswerPick) =>
    setLookup.mutate({ lookup, ...answerChange(answer, actor) }, { onError: couldnt(answer === OTTERFLO ? "turn it on" : "change who answers it") });

  if (isApiError(page.error, "not_found")) return <NoSuchCategory />;
  return (
    <ToolPage places={[TO_LOOKUPS, { icon: <CategoryIcon category={categoryId} size={16} strokeWidth={1.8} />, label: title ?? "Category" }]}>
      {page.data ? (
        <PageBody>
          <LookupCategoryView
            workspaceId={workspace.id}
            page={page.data}
            backend={overview.data?.backend ?? null}
            canManage={page.data.canManage ?? overview.data?.canManage ?? canManageWorkspace(workspace.role)}
            highlight={search.lookup ?? null}
            onCategory={turnCategory}
            onLookup={(lookup, on) => setLookup.mutate({ lookup, patch: { on } }, { onError: couldnt(on ? "turn it on" : "turn it off") })}
            onAnswer={pick}
            onTeam={(teamId, on) => setTeam.mutate({ teamId, on }, { onError: couldnt("change that folder") })}
            onNewFolders={(on) => settings.mutate({ newTeamFoldersOn: on }, { onError: couldnt("change what new team folders start with") })}
          />
        </PageBody>
      ) : page.isError ? (
        <DidNotLoad icon={<CategoryTile category={categoryId} size={56} />} title="These lookups didn’t load" error={page.error} onRetry={() => void page.refetch()} />
      ) : (
        <Loading category={categoryId} title={title} />
      )}
    </ToolPage>
  );
}

export interface LookupCategoryViewProps {
  workspaceId: string;
  page: CategoryPageData;
  /** Which lookup service the server has. Null while that isn't known. */
  backend?: LookupBackend | null;
  canManage: boolean;
  /** `?lookup=`: scrolled to, and lit for a moment. */
  highlight?: string | null;
  /** The dev gallery shows the menu of one lookup. */
  menuOpenFor?: string | null;
  onCategory: (on: boolean) => void;
  onLookup: (lookup: string, on: boolean) => void;
  onAnswer: (lookup: string, answer: AnswerPick) => void;
  onTeam: (teamId: string, on: boolean) => void;
  onNewFolders: (on: boolean) => void;
}

/** What scrolls, on data: tests and the dev gallery render it without a server. */
export function LookupCategoryView({ workspaceId, page, backend = null, canManage, highlight = null, menuOpenFor = null, onCategory, onLookup, onAnswer, onTeam, onNewFolders }: LookupCategoryViewProps) {
  const { category, teams, lookups } = page;
  const detailed = useView() === "detailed";
  const available = lookups.filter((lookup) => lookup.available).length;
  const off = !category.on;
  const soon = available === 0;
  const lit = useLit(highlight);
  const facts = soon
    ? [`${lookupsCount(lookups.length)} to come`]
    : off
      ? [offLine({ offBy: category.offBy ?? null, offAt: category.offAt ?? null }), "Agents don’t see its lookups"]
      : [usableLine({ lookupsOn: lookupsOn(lookups), available }), `${moneyLabel(category.monthCents)} this month`];

  return (
    <>
      <ThingHead
        picture={<CategoryTile category={category.id} off={off || soon} size={56} />}
        name={category.title}
        tags={soon ? <Tag tone="gray">Coming soon</Tag> : null}
        action={
          soon ? null : (
            <>
              <TeamFoldersChoice
                workspaceId={workspaceId}
                category={category.title}
                teams={teams}
                newTeamFoldersOn={page.newTeamFoldersOn}
                categoryOff={off}
                canManage={canManage}
                onTeam={onTeam}
                onNewFolders={onNewFolders}
              />
              {canManage ? <OnOff label={category.title} on={category.on} canManage onChange={onCategory} /> : null}
            </>
          )
        }
      >
        {facts.map((fact) => (
          <span key={fact} className="tabular-nums">
            {fact}
          </span>
        ))}
      </ThingHead>
      {backend ? <BackendNotice backend={backend} className="mt-5" /> : null}

      <section aria-labelledby="lookup-list" className="pt-6">
        <SectionTitle id="lookup-list" action={category.platforms.length && !detailed ? <PlatformLogos platforms={category.platforms} max={8} /> : null}>
          What agents can look up
        </SectionTitle>
        {category.platforms.length && detailed ? <PlatformNames platforms={category.platforms} className="pt-1 pb-2" /> : null}
        <Card role="list" aria-labelledby="lookup-list" className="mt-1.5 bg-transparent">
          {lookups.map((row) => (
            <LookupRow
              key={row.id}
              ref={row.id === highlight ? lit.row : undefined}
              row={row}
              categoryOff={off}
              canManage={canManage}
              highlighted={row.id === lit.id}
              onToggle={(next) => onLookup(row.id, next)}
              answer={<AnsweredBy workspaceId={workspaceId} row={row} canManage={canManage} defaultOpen={menuOpenFor === row.id} onPick={(answer) => onAnswer(row.id, answer)} />}
            />
          ))}
        </Card>
        {canManage ? null : <p className="pt-2.5 text-xs text-muted-foreground">Only owners and admins change lookups.</p>}
      </section>
    </>
  );
}

/** Brings the lookup an address names into view, and lights it until the reader has found it. */
function useLit(id: string | null) {
  const row = useRef<HTMLLIElement | null>(null);
  const [lit, setLit] = useState(id);
  useEffect(() => {
    if (!id) return;
    row.current?.scrollIntoView({ block: "center" });
    setLit(id);
    const timer = setTimeout(() => setLit(null), 2400);
    return () => clearTimeout(timer);
  }, [id]);
  return { row, id: lit };
}

function NoSuchCategory() {
  return (
    <MissingPage
      action={
        <Link {...lookupsAt.page()} className={buttonVariants({ size: "page" })}>
          All lookups
        </Link>
      }
    />
  );
}

function Loading({ category, title }: { category: string; title: string | null }) {
  return (
    <PageBody aria-busy="true" aria-label="Loading these lookups">
      <div className="flex min-h-14 items-center gap-4">
        <CategoryTile category={category} size={56} />
        {title ? <h1 className="text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground">{title}</h1> : <Skeleton className="h-4 w-48" />}
      </div>
      <Card className="mt-16 bg-transparent">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="flex h-14 items-center gap-3 border-t border-line-subtle px-3.5 first:border-t-0">
            <Skeleton className="size-7 rounded-[7px]" />
            <span className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-2.5 w-40" />
              <Skeleton className="h-2 w-64 max-w-full" />
            </span>
          </div>
        ))}
      </Card>
    </PageBody>
  );
}
