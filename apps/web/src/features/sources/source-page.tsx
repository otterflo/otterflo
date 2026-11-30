import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { ArrowRight01Icon, DatabaseAddIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { sourceQuery, sourcesQuery, type Source } from "./api";
import { isQueryable, statusLabel } from "./connect";
import { AccessTab } from "./access-tab";
import { MaskingActions, MaskingTab } from "./masking-tab";
import { emptyDraft, type RulesDraft } from "./rules";
import { CONNECT } from "./side-panel";
import { DatabaseTile, ReadOnlyChip, StatusDot } from "./source-bits";
import type { MaskingSearch, SourceSearch, SourceTab } from "./search";
import { TablesTab } from "./tables-tab";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";

const TAB_LABELS: Record<SourceTab, string> = { tables: "Tables", masking: "Masking", access: "Access" };

/** `/plugins`: the first database, or the empty state. */
export function PluginsHome() {
  const { workspace } = useActiveWorkspace();
  const sources = useQuery(sourcesQuery(workspace.id));
  const navigate = useNavigate();
  const first = sources.data?.[0];
  useEffect(() => {
    if (first) void navigate({ ...at.database(first), search: {}, replace: true });
  }, [first, navigate]);
  if (sources.isPending || first) return <div className="flex-1 bg-background" />;
  const manage = workspace.role !== "member";
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3.5 bg-background pb-16">
      <DatabaseTile size={28} />
      <div className="flex flex-col items-center gap-1 text-center">
        <h1 className="text-md font-semibold">{sources.isError ? "Can't load the plugins" : "No databases yet"}</h1>
        <p className="max-w-80 text-xs text-muted-foreground">
          {sources.isError
            ? "Try again in a moment."
            : manage
              ? "Connect a Postgres database, read-only. You decide which columns each team sees."
              : "When an owner or admin connects a database to one of your team folders, it shows here."}
        </p>
      </div>
      {manage && !sources.isError ? (
        <Button onClick={() => void navigate(CONNECT())}>
          <HugeiconsIcon icon={DatabaseAddIcon} strokeWidth={1.5} data-icon="inline-start" />
          Connect Postgres
        </Button>
      ) : null}
    </div>
  );
}

/**
 * A database (W38, W39): its place in its team folder, then Tables, and for owners and admins
 * Masking and Access. Browse pages fill the width; Access is a settings column.
 */
export function SourcePage() {
  const params = useParams({ strict: false }) as { source: string };
  const sourceId = idFromSlug(params.source) ?? "";
  const search = useSearch({ strict: false }) as SourceSearch;
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const manage = workspace.role !== "member";
  const source = useQuery(sourceQuery(sourceId));
  const teams = useQuery(teamsQuery(workspace.id));
  const [draft, setDraft] = useState<RulesDraft>(emptyDraft);

  // Another source starts with no unsaved changes.
  const [draftFor, setDraftFor] = useState(sourceId);
  if (draftFor !== sourceId) {
    setDraftFor(sourceId);
    setDraft(emptyDraft);
  }

  const tab: SourceTab = manage && search.tab ? search.tab : "tables";
  const setTab = (next: SourceTab) =>
    void navigate({ to: ".", search: (previous: SourceSearch) => ({ ...previous, tab: next === "tables" ? undefined : next }) });
  // Masking's own part of the address: an Inbox item's columns, or the recommended rules to open.
  const setMaskingSearch = useCallback(
    (next: MaskingSearch) =>
      void navigate({ to: ".", replace: true, search: (previous: SourceSearch) => ({ ...previous, notice: next.notice, recommend: next.recommend }) }),
    [navigate],
  );

  const team = useMemo(() => teams.data?.find((item) => item.id === source.data?.teamId), [teams.data, source.data?.teamId]);
  useCanonicalAddress(source.data ? at.database(source.data) : null, source.data ? params.source === namedParam(source.data) : true);

  if (source.isPending) return <SourcePageSkeleton />;
  if (source.isError) {
    const gone = isApiError(source.error, "not_found");
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-background pb-16 text-center">
        <h1 className="text-md font-semibold">{gone ? "This database isn't here" : "Can't open this database"}</h1>
        <p className="max-w-96 text-xs text-muted-foreground">
          {gone ? "It was removed, or it's in a folder you can't open." : source.error.message}
        </p>
        {!gone ? (
          <Button variant="outline" size="sm" onClick={() => void source.refetch()}>
            Try again
          </Button>
        ) : null}
      </div>
    );
  }

  const data = source.data;
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <TopBar
        source={data}
        folder={<TeamFolderSquare team={team ?? { color: "indigo" }} size={14} />}
        tab={TAB_LABELS[tab]}
        actions={tab === "masking" ? <MaskingActions sourceId={data.id} draft={draft} setDraft={setDraft} /> : null}
      />
      <header className="flex shrink-0 flex-col gap-3 border-b border-border px-6 pt-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <DatabaseTile size={28} />
          <h1 className="min-w-0 truncate text-lg font-semibold tracking-[-0.01em]">{data.name}</h1>
          {isQueryable(data.status) ? <ReadOnlyChip /> : <StatusDot status={data.status} withLabel />}
          <span className="min-w-0 truncate text-xs text-muted-foreground">{headerMeta(data)}</span>
        </div>
        {manage ? (
          <Tabs value={tab} onValueChange={(value) => setTab(value as SourceTab)}>
            <TabsList variant="line" className="gap-[18px] border-b-0 group-data-horizontal/tabs:border-b-0">
              {(Object.keys(TAB_LABELS) as SourceTab[]).map((key) => (
                <TabsTrigger key={key} value={key} className="px-0">
                  {TAB_LABELS[key]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : (
          <div className="h-1" />
        )}
      </header>
      {tab === "tables" ? (
        <TablesTab source={data} tableId={search.table} manage={manage} onManage={(next) => setTab(next)} />
      ) : tab === "masking" ? (
        <MaskingTab
          source={data}
          tableId={search.table}
          draft={draft}
          setDraft={setDraft}
          search={{ notice: search.notice, recommend: search.recommend }}
          onSearch={setMaskingSearch}
        />
      ) : (
        <AccessTab source={data} />
      )}
    </ShortcutScope>
  );
}

function headerMeta(source: Source): string {
  const parts: string[] = [];
  parts.push(source.kind === "postgres" ? "Postgres" : source.kind);
  if (source.tables > 0) parts.push(`${source.tables} ${source.tables === 1 ? "table" : "tables"}`);
  if (source.runner) parts.push(`through ${source.runner.name}`);
  parts.push(`${source.audience.name} view for you`);
  if (!isQueryable(source.status)) parts.push(source.statusMessage ?? statusLabel(source.status));
  return parts.join(" · ");
}

/** The 38px bar: where the database is, and the open tab's actions at the right. */
function TopBar({ source, folder, tab, actions }: { source: Source; folder: ReactNode; tab: string; actions: ReactNode }) {
  return (
    <div className="flex h-[38px] shrink-0 items-center gap-1.5 border-b border-border pr-2 pl-4">
      {folder}
      <span className="truncate text-xs text-muted-foreground">{source.folder.name}</span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate text-xs text-muted-foreground">{source.name}</span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate text-xs font-medium text-foreground">{tab}</span>
      <span className="flex-1" />
      {actions}
    </div>
  );
}

function SourcePageSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the database" className="flex flex-1 flex-col bg-background">
      <div className="h-[38px] border-b border-border" />
      <div className="flex flex-col gap-3 border-b border-border px-6 pt-4 pb-3">
        <div className="flex items-center gap-2.5">
          <Skeleton className="size-7 rounded-[7px]" />
          <Skeleton className="h-4 w-40" />
        </div>
        <Skeleton className="h-3 w-56" />
      </div>
    </div>
  );
}
