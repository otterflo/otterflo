import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { PageHeader } from "@/features/tasks/task-bits";
import { DiscoverBody } from "./discover-page";
import { LookupCategoryCardStub, lookupsSummaryQuery, noLookupsLine } from "./lookups-stub";
import { discoverAt } from "./routes";

/*
 * `/plugins/lookups` and `/plugins/lookups/:category` until the lookups feature lands
 * (features/lookups/routes.ts's `lookupsRoutes(parent)` replaces these two routes in
 * activity.tsx): the categories, so Discover's links and the side panel's Lookups row lead
 * somewhere real instead of the database route.
 */
export function LookupsPageStub() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { category?: string };
  const lookups = useQuery(lookupsSummaryQuery(workspace.id));
  const rows = (lookups.data?.categories ?? []).filter((row) => !params.category || row.id === params.category);
  const title = params.category ? (rows[0]?.title ?? "Lookups") : "Lookups";
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PageHeader>
        <Link {...at.plugins()} search={{}} className="shrink-0 text-sm text-muted-foreground hover:text-foreground">
          Plugins
        </Link>
        <span className="text-muted-foreground">›</span>
        {params.category ? (
          <>
            <Link {...discoverAt.lookups()} className="shrink-0 text-sm text-muted-foreground hover:text-foreground">
              Lookups
            </Link>
            <span className="text-muted-foreground">›</span>
          </>
        ) : null}
        <span className="truncate text-sm text-foreground" aria-current="page">
          {title}
        </span>
      </PageHeader>
      <DiscoverBody>
        <header className="flex flex-col gap-1">
          <h1 className="text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground">{title}</h1>
          <p className="text-sm text-muted-foreground">Built-in lookups answer from the public web and data sources. No account needed, paid per call.</p>
        </header>
        {noLookupsLine(lookups.data) ? (
          <p className="text-sm text-muted-foreground">{noLookupsLine(lookups.data)}</p>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3">
            {rows.map((row) => (
              <LookupCategoryCardStub key={row.id} category={row} compact={false} />
            ))}
          </div>
        )}
      </DiscoverBody>
    </ShortcutScope>
  );
}
