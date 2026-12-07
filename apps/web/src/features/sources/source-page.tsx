import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { sourceQuery, type Source } from "./api";
import { isQueryable, statusLabel } from "./connect";
import { AccessTab } from "./access-tab";
import { MaskingActions, MaskingTab } from "./masking-tab";
import { emptyDraft, type RulesDraft } from "./rules";
import { DatabaseOverview } from "./overview";
import { DatabaseTile, ReadOnlyChip, StatusDot } from "./source-bits";
import { startNewChatWith } from "@/features/chats/new-chat-text";
import type { MaskingSearch, SourceSearch, SourceTab } from "./search";
import { TablesTab } from "./tables-tab";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";

const TAB_LABELS: Record<SourceTab, string> = { overview: "Overview", tables: "Tables", masking: "Masking", access: "Access" };
/** The tabs members see: owners and admins also set masking and access. */
const MEMBER_TABS: readonly SourceTab[] = ["overview", "tables"];

/**
 * A database (W38, W39, W142b): its place in its team folder; Overview (what agents may do with
 * it, by the workspace's tool rules, and Lately); Tables; and for owners and admins Masking and
 * Access. Browse pages fill the width; Access is a settings column.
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

  const tabs = manage ? (Object.keys(TAB_LABELS) as SourceTab[]) : MEMBER_TABS;
  const tab: SourceTab = search.tab && tabs.includes(search.tab) ? search.tab : search.table ? "tables" : "overview";
  const setTab = (next: SourceTab) =>
    void navigate({
      to: ".",
      search: (previous: SourceSearch) => ({ ...previous, tab: next === "overview" ? undefined : next, table: next === "overview" ? undefined : previous.table }),
    });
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
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{headerMeta(data)}</span>
          {isQueryable(data.status) ? (
            <Button
              shortcut="mod+enter"
              className="shrink-0"
              onClick={() => {
                // Q6: a new chat that names the database, for the person to finish.
                startNewChatWith(`Use the ${data.name} database to `);
                void navigate(at.chats());
              }}
            >
              Use in a chat
            </Button>
          ) : null}
        </div>
        <Tabs value={tab} onValueChange={(value) => setTab(value as SourceTab)}>
          <TabsList variant="line" className="gap-[18px] border-b-0 group-data-horizontal/tabs:border-b-0">
            {tabs.map((key) => (
              <TabsTrigger key={key} value={key} className="px-0">
                {TAB_LABELS[key]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </header>
      {tab === "overview" ? (
        <DatabaseOverview source={data} manage={manage} />
      ) : tab === "tables" ? (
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
