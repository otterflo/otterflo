import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useCallback, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { PageBody, ThingHead } from "@otterflo/ui/components/page-body";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { Tag } from "@otterflo/ui/components/tag";
import { Alert02Icon, InformationCircleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useView } from "@/lib/theme/view";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { usePageAbout } from "@/features/chats/beside/about";
import { missingName } from "@/features/empty/missing-name";
import { MissingPage } from "@/features/empty/missing-page";
import { Strip } from "@/features/tools/strip";
import { DidNotLoad, ToolPage } from "@/features/tools/tool-page";
import { AccessTab } from "./access-tab";
import { schemaQuery, sourceKeys, sourceQuery, useUpdateSource, type Source } from "./api";
import { isQueryable, statusLabel } from "./connect";
import { queryErrorText } from "./errors";
import { FolderChoice, foldersInOrder, usedBy } from "./folder-choice";
import { MaskingActions } from "./masking-actions";
import { MaskingTab } from "./masking-tab";
import { DatabaseOverview } from "./overview";
import { RunnerFixCard, useSourceRunner } from "./runner-source-bits";
import type { MaskingSearch, SourceSearch, SourceTab } from "./search";
import { COLUMN, DatabaseTile, viewWords } from "./source-bits";
import { SourceMenu, useCheckNow } from "./source-menu";
import { TablesTab } from "./tables-tab";

const TABS: readonly { id: SourceTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "tables", label: "Tables" },
  { id: "masking", label: "Masking" },
  { id: "access", label: "Access" },
];

/** The two a member has: masking and access belong to owners and admins. */
const FOR_MEMBERS: readonly SourceTab[] = ["overview", "tables"];

/** A database: what agents may do with it and what they did lately, its tables, and for owners and admins its masking and its connection. */
export function SourcePage() {
  const params = useParams({ strict: false }) as { source: string };
  const sourceId = idFromSlug(params.source) ?? "";
  // Another database is another page: nothing of the last one stays open on it.
  return <Database key={sourceId} sourceId={sourceId} param={params.source} />;
}

function Database({ sourceId, param }: { sourceId: string; param: string }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const source = useQuery({
    ...sourceQuery(sourceId),
    // What the side panel knows of it is enough to draw the page with.
    placeholderData: () => queryClient.getQueryData<Source[]>(sourceKeys.all(workspace.id))?.find((each) => each.id === sourceId),
  });
  const data = source.data;
  useCanonicalAddress(data ? at.database(data) : null, data ? param === namedParam(data) : true);
  usePageAbout(data ? { kind: "database", id: data.id, label: data.name, placeholder: "Ask about this database" } : null, data?.folder.rootId);

  if (source.isError && isApiError(source.error, "not_found")) return <MissingPage name={missingName(param)} />;
  if (data) return <DatabasePage source={data} />;
  if (source.isError) {
    return (
      <ToolPage places={[{ icon: <DatabaseTile size={16} />, label: missingName(param) ?? "Database" }]}>
        <DidNotLoad icon={<DatabaseTile size={48} />} title="This database didn’t load" error={source.error} onRetry={() => void source.refetch()} />
      </ToolPage>
    );
  }
  return <Loading />;
}

function DatabasePage({ source }: { source: Source }) {
  const search = useSearch({ strict: false }) as SourceSearch;
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const manage = workspace.role !== "member";
  const tabs = manage ? TABS : TABS.filter(({ id }) => FOR_MEMBERS.includes(id));
  const tab = tabs.some(({ id }) => id === search.tab) ? search.tab! : search.table ? "tables" : "overview";

  const setTab = (next: SourceTab) =>
    void navigate({
      to: ".",
      search: (previous: SourceSearch) => ({ ...previous, tab: next === "overview" ? undefined : next, table: next === "overview" ? undefined : previous.table }),
    });
  const setTable = (of: SourceTab, table: string) => void navigate({ to: ".", search: (previous: SourceSearch) => ({ ...previous, tab: of, table }) });
  // Masking's own part of the address: an Inbox item's columns, or the recommended rules to open.
  const setMaskingSearch = useCallback(
    (next: MaskingSearch) =>
      void navigate({ to: ".", replace: true, search: (previous: SourceSearch) => ({ ...previous, notice: next.notice, recommend: next.recommend }) }),
    [navigate],
  );

  return (
    <ToolPage
      places={[{ icon: <DatabaseTile size={16} />, label: source.name }]}
      actions={
        <>
          {manage ? <MaskingActions source={source} /> : null}
          <SourceMenu source={source} manage={manage} />
        </>
      }
    >
      <PageBody width="list" className={cn(tab === "tables" && "pb-6")}>
        <div className={COLUMN}>
          <Head source={source} manage={manage} />
          <Standing source={source} manage={manage} onChecks={tab === "access" ? null : () => setTab("access")} />
        </div>
        <Tabs value={tab} onValueChange={(next) => setTab(next as SourceTab)} className="flex-[1_0_auto] gap-0">
          <div className={cn(COLUMN, "flex pt-6")}>
            <TabsList aria-label={source.name}>
              {tabs.map(({ id, label }) => (
                <TabsTrigger key={id} value={id}>
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent value="overview" className={cn(COLUMN, "flex-none pt-6")}>
            <DatabaseOverview source={source} manage={manage} />
          </TabsContent>
          <TabsContent value="tables" className="flex flex-[1_0_auto] flex-col pt-4">
            <TablesTab source={source} tableId={search.table} manage={manage} onManage={setTab} onTable={(table) => setTable("tables", table)} />
          </TabsContent>
          {manage ? (
            <>
              <TabsContent value="masking" className="flex flex-none flex-col pt-4">
                <MaskingTab source={source} tableId={search.table} search={{ notice: search.notice, recommend: search.recommend }} onSearch={setMaskingSearch} onTable={(table) => setTable("masking", table)} />
              </TabsContent>
              <TabsContent value="access" className={cn(COLUMN, "flex-none pt-6")}>
                <AccessTab source={source} />
              </TabsContent>
            </>
          ) : null}
        </Tabs>
      </PageBody>
    </ToolPage>
  );
}

/** Who it is, and whose. Its team folder is who can use it, so that is the one thing to pick here. */
function Head({ source, manage }: { source: Source; manage: boolean }) {
  const { workspace } = useActiveWorkspace();
  const teams = useQuery(teamsQuery(workspace.id));
  const update = useUpdateSource(workspace.id);
  const team = teams.data?.find((each) => each.id === source.teamId);
  const words = usedBy(source.folder, team);
  const detailed = useView() === "detailed";
  // A member counts the tables they can read: the others aren't theirs to know of.
  const readable = useQuery({ ...schemaQuery(source.id), enabled: !manage && isQueryable(source.status) });
  const tables = manage ? source.tables : (readable.data?.tables.length ?? 0);

  const move = (to: { id: string; name: string }, undo?: { id: string; name: string }) =>
    update.mutate(
      { sourceId: source.id, teamId: to.id },
      {
        onSuccess: () => toast.success(`${source.name} is in ${to.name} now`, undo ? { action: { label: "Undo", onClick: () => move(undo) } } : undefined),
        onError: (error) => toast.error(`Couldn’t move ${source.name}`, { description: queryErrorText(error) }),
      },
    );

  return (
    <ThingHead
      picture={<DatabaseTile size={56} />}
      name={source.name}
      // A warning is for those who can do something about it, and they read it under this.
      tags={isQueryable(source.status) ? null : <Tag tone={source.status === "untested" ? "gray" : "red"}>{statusLabel(source.status)}</Tag>}
      action={
        manage ? (
          <FolderChoice
            teams={foldersInOrder(teams.data)}
            value={source.teamId}
            label={words}
            disabled={update.isPending || !teams.data}
            onPick={(to) => move(to, { id: source.teamId, name: source.folder.name })}
          />
        ) : (
          <span className="truncate text-sm text-muted-foreground">{words}</span>
        )
      }
    >
      <span>Postgres</span>
      <span>Read-only</span>
      {tables > 0 ? (
        <span>
          {tables.toLocaleString("en-US")} {tables === 1 ? "table" : "tables"}
        </span>
      ) : null}
      {detailed && source.runner ? <span>Through {source.runner.name}</span> : null}
      {detailed ? <span>{viewWords(source.audience)}</span> : null}
    </ThingHead>
  );
}

/** Why it can't be used, or only with a warning, and what helps. Nothing while all is well. */
function Standing({ source, manage, onChecks }: { source: Source; manage: boolean; /** Shows the checks. Null where they show already, with their own way to run them again. */ onChecks: (() => void) | null }) {
  const { state } = useSourceRunner(source);
  const { check, checking } = useCheckNow(source);
  if (state === "removed" || state === "offline") return <RunnerFixCard source={source} className="mt-5" />;
  if (source.status === "ready" || (source.status === "warning" && !manage)) return null;
  // The checks themselves say it better.
  if (!onChecks && source.status !== "untested") return null;
  const broken = source.status === "refused" || source.status === "unreachable";
  const words = source.status === "untested" ? (manage ? "Nobody can use it until its connection is checked." : "Nobody can use it until an owner or admin has checked its connection.") : source.statusMessage;
  return (
    <Strip
      icon={broken ? Alert02Icon : InformationCircleIcon}
      tone={broken ? "red" : "quiet"}
      className="mt-5"
      action={
        manage && onChecks ? (
          <>
            <Button variant="outline" size="sm" loading={checking} onClick={check}>
              {source.status === "untested" ? "Check it" : "Check again"}
            </Button>
            {source.status === "untested" ? null : (
              <Button variant="ghost" size="sm" onClick={onChecks}>
                See the checks
              </Button>
            )}
          </>
        ) : null
      }
    >
      {words ?? "Its last check didn’t pass."}
    </Strip>
  );
}

function Loading(): ReactNode {
  return (
    <ToolPage places={[{ icon: <DatabaseTile size={16} />, label: "Database" }]}>
      <PageBody width="list" aria-busy="true" aria-label="Loading the database">
        <div className={COLUMN}>
          <div className="flex items-center gap-4">
            <Skeleton className="size-14 rounded-2xl" />
            <span className="flex flex-col gap-3">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-2.5 w-64" />
            </span>
          </div>
        </div>
      </PageBody>
    </ToolPage>
  );
}
