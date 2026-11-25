import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { ArrowRight01Icon, DatabaseAddIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { sourcesQuery } from "./api";
import { statusLabel } from "./connect";
import { CONNECT } from "./side-panel";
import { DatabaseTile, StatusDot } from "./source-bits";

/** "Connect Postgres" at the top of Settings › Connections (W12, W37), for owners and admins. */
export function ConnectDatabaseButton() {
  const { workspace } = useActiveWorkspace();
  if (workspace.role === "member") return null;
  return (
    <Link {...CONNECT()} className={buttonVariants({ size: "default" })}>
      <HugeiconsIcon icon={DatabaseAddIcon} strokeWidth={1.5} data-icon="inline-start" />
      Connect Postgres
    </Link>
  );
}

/** The workspace's databases in Settings › Connections: one row each, opening its page. */
export function DatabasesSection() {
  const { workspace } = useActiveWorkspace();
  const sources = useQuery(sourcesQuery(workspace.id));
  if (sources.isPending) return <Skeleton className="h-12 w-full rounded-xl" />;
  if (sources.isError || sources.data.length === 0) return null;
  return (
    <section aria-label="Databases" className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2 pl-1">
        <h2 className="text-sm font-semibold">Databases</h2>
        <span className="text-xs text-muted-foreground tabular-nums">{sources.data.length}</span>
      </div>
      <ul className="flex flex-col rounded-xl border border-border">
        {sources.data.map((source) => (
          <li key={source.id} className="border-b border-border last:border-b-0">
            <Link
              {...at.connection(source)}
              search={{}}
              className={cn("flex h-12 items-center gap-3 px-3.5 outline-none hover:bg-accent focus-visible:bg-accent")}
            >
              <DatabaseTile size={20} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm">{source.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {source.folder.name} · {source.tables} {source.tables === 1 ? "table" : "tables"}
                  {source.runner ? ` · through ${source.runner.name}` : ""}
                </span>
              </span>
              <StatusDot status={source.status} />
              <span className="w-36 truncate text-xs text-muted-foreground">{statusLabel(source.status)}</span>
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
