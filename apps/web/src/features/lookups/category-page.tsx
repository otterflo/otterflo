import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError } from "@/features/settings/settings-page";
import { lookupCategoryQuery, lookupsQuery, useLookupSettings, useSetCategory, useSetLookup, useSetTeamCategory } from "./api";
import { AnsweredByMenu } from "./answered-by-menu";
import { CategoryTile } from "./category-icons";
import { countLabel, moneyLabel, offLine, onLine } from "./format";
import { LOOKUPS_CRUMB, LookupsFrame, LookupSwitch, PLUGINS_CRUMB, SectionHeading, StatusBadge } from "./lookup-bits";
import { LookupRow, LookupTableHeader } from "./lookup-row";
import { lookupsOn } from "./model";
import { PlatformChips } from "./platform-logos";
import { lookupsAt, type LookupCategorySearch } from "./routes";
import { TeamFoldersCard } from "./team-folders-card";
import type { Answerer, LookupCategoryPage as CategoryPageData } from "./types";

const couldnt = (what: string) => () => toast.error(`Couldn't ${what}. Try again.`);

/**
 * A category opened (P10, P11; contracts/lookups.md, "category-page.tsx"): its switch, its
 * platforms, which team folders use it, and each lookup with its price and switch. A lookup that
 * is off can name a connected plugin that answers instead (P11's menu).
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
  const canManage = page.data?.canManage ?? overview.data?.canManage ?? canManageWorkspace(workspace.role);
  const title = page.data?.category.title ?? overview.data?.categories.find((one) => one.id === categoryId)?.title ?? "Category";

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

  return (
    <LookupsFrame crumbs={[PLUGINS_CRUMB, LOOKUPS_CRUMB, { label: title }]} narrow>
      {page.isPending ? (
        <CategorySkeleton />
      ) : page.isError ? (
        isApiError(page.error, "not_found") ? (
          <NoSuchCategory />
        ) : (
          <LoadError error={page.error} onRetry={() => void page.refetch()} />
        )
      ) : (
        <LookupCategoryView
          workspaceId={workspace.id}
          page={page.data}
          canManage={canManage}
          highlight={search.lookup ?? null}
          onCategory={turnCategory}
          onLookup={(lookup, on) => setLookup.mutate({ lookup, patch: { on } }, { onError: couldnt(on ? "turn it on" : "turn it off") })}
          onAnswer={(lookup, answerer) =>
            setLookup.mutate(
              { lookup, patch: { answeredBy: answerer ? { accountId: answerer.accountId } : null }, answeredBy: answerer ? { ...answerer, setBy: actor } : null },
              { onError: couldnt("change what answers it") },
            )
          }
          onTeam={(teamId, on) => setTeam.mutate({ teamId, on }, { onError: couldnt("change that folder") })}
          onNewFolders={(on) => settings.mutate({ newTeamFoldersOn: on }, { onError: couldnt("change new team folders") })}
        />
      )}
    </LookupsFrame>
  );
}

export interface LookupCategoryViewProps {
  workspaceId: string;
  page: CategoryPageData;
  canManage: boolean;
  /** `?lookup=`: scrolled to and highlighted. */
  highlight?: string | null;
  /** The dev gallery opens P11's menu on one lookup. */
  menuOpenFor?: string | null;
  onCategory: (on: boolean) => void;
  onLookup: (lookup: string, on: boolean) => void;
  onAnswer: (lookup: string, answerer: Answerer | null) => void;
  onTeam: (teamId: string, on: boolean) => void;
  onNewFolders: (on: boolean) => void;
}

/** P10 and P11 on data: the part tests and the dev gallery render. */
export function LookupCategoryView({ workspaceId, page, canManage, highlight = null, menuOpenFor = null, onCategory, onLookup, onAnswer, onTeam, onNewFolders }: LookupCategoryViewProps) {
  const { category } = page;
  const off = !category.on;
  const on = lookupsOn(page.lookups);
  const [menuFor, setMenuFor] = useState<string | null>(menuOpenFor);
  const highlighted = useRef<HTMLLIElement | null>(null);
  const [flash, setFlash] = useState(highlight);

  useEffect(() => {
    if (!highlight) return;
    highlighted.current?.scrollIntoView({ block: "center" });
    setFlash(highlight);
    const timer = setTimeout(() => setFlash(null), 2400);
    return () => clearTimeout(timer);
  }, [highlight]);

  return (
    <>
      <header className="flex flex-col gap-4">
        <div className="flex items-center gap-3.5">
          <CategoryTile category={category.id} off={off || category.status === "coming_soon"} size="lg" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <h1 className={cn("truncate text-2xl leading-[30px] font-semibold tracking-[-0.02em]", off ? "text-muted-foreground" : "text-foreground")}>{category.title}</h1>
              <StatusBadge status={category.status} />
            </div>
            <p className="text-[13px] leading-[18px] text-muted-foreground">
              {off
                ? `${offLine({ offBy: category.offBy ?? null, offAt: category.offAt ?? null })} · agents don't see its lookups`
                : `${countLabel(on)} of ${countLabel(category.lookups)} lookups on · ${moneyLabel(category.monthCents)} this month`}
            </p>
          </div>
          <LookupSwitch label={`${category.title} on`} checked={category.on} canManage={canManage} onCheckedChange={onCategory} />
        </div>
        {category.platforms.length ? <PlatformChips platforms={category.platforms} /> : null}
      </header>

      <TeamFoldersCard
        category={category.title}
        teams={page.teams}
        newTeamFoldersOn={page.newTeamFoldersOn}
        categoryOff={off}
        canManage={canManage}
        onTeam={onTeam}
        onNewFolders={onNewFolders}
      />

      <section className="flex flex-col gap-2.5" aria-labelledby="lookup-list">
        <SectionHeading id="lookup-list" title="Lookups" note={onLine(on, page.lookups.length)} />
        <div className="@container flex flex-col overflow-clip rounded-[10px] border border-border bg-card">
          <LookupTableHeader />
          <ul className={cn(off && "[&>li]:opacity-70")}>
            {page.lookups.map((row) => (
              <LookupRow
                key={row.id}
                ref={row.id === highlight ? highlighted : undefined}
                row={row}
                categoryOff={off}
                canManage={canManage}
                highlighted={row.id === flash}
                onToggle={(next) => onLookup(row.id, next)}
                menu={(trigger) => (
                  <AnsweredByMenu
                    workspaceId={workspaceId}
                    lookup={row.id}
                    title={row.title}
                    current={row.answeredBy?.accountId ?? null}
                    open={menuFor === row.id}
                    onOpenChange={(open) => setMenuFor(open ? row.id : null)}
                    onPick={(answerer) => onAnswer(row.id, answerer)}
                    trigger={trigger}
                  />
                )}
              />
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}

function NoSuchCategory() {
  return (
    <div className="flex flex-col items-start gap-3">
      <h1 className="text-2xl leading-[30px] font-semibold tracking-[-0.02em] text-foreground">No such category</h1>
      <p className="text-sm text-muted-foreground">This server has no lookups by that name. It may have been renamed.</p>
      <Link {...lookupsAt.page()} className={buttonVariants({ variant: "outline" })}>
        All lookups
      </Link>
    </div>
  );
}

function CategorySkeleton() {
  return (
    <div className="flex flex-col gap-7" aria-busy>
      <div className="flex items-center gap-3.5">
        <Skeleton className="size-12 rounded-xl" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-3.5 w-64" />
        </div>
      </div>
      <Skeleton className="h-[176px] rounded-[10px]" />
      <div className="flex flex-col overflow-clip rounded-[10px] border border-border">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="flex h-14 items-center gap-3 border-b border-border px-3.5 last:border-b-0">
            <Skeleton className="size-7 rounded-[7px]" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-64" />
            </div>
            <Skeleton className="h-4 w-8 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
