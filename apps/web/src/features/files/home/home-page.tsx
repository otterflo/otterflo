import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { CheckmarkCircle02Icon, HugeiconsIcon, Message01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useStoredState } from "@/lib/local-storage";
import type { StorageClient } from "@/lib/storage/client";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, type TreeState } from "@/lib/tree/tree-state";
import { useNow } from "@/features/chats/use-now";
import { openRunSheet } from "@/features/runs/run-sheet-store";
import { DesignIcon, FileIcon, TeamFolderSquare } from "../file-icon";
import { FirstRun } from "../first-run";
import { MyFilesSquare } from "../from-chats";
import { isMyFilesRoot } from "../my-files";
import { useTeamsByRoot } from "../use-teams";
import { filesHomeQuery, markHomeSeen, type FilesHome as FilesHomeData, type HomeSuggestion } from "./api";
import { CardPreview, type PreviewSource } from "./home-previews";
import { filterRows, homeCards, homeRows, type HomeActor, type HomeCard, type HomeFile, type HomeRow, type HomeWho } from "./group";
import { actorName, forWhom, othersText, reasonText, rowAction, runStateView, sinceText, whenText, whereText } from "./reasons";
import { startSeenTimer } from "./seen";
import { useRunLeads } from "@/features/swarms/run-leads";

/*
 * Files Home (W139; contracts/product-api.md, "Files Home"): what Files shows while no file is
 * open. Jump back in, the files the person most likely wants next, each with a preview and its
 * reason; then Since you were here, what changed since their last visit, by people and by agents,
 * with Everyone, People and Agents. New chat is one click away in the header. A browse page: it
 * fills the width.
 */

/** Rows shown before "Show N more". */
const FIRST_ROWS = 8;
/** A card's narrowest width; the row holds as many as fit, up to 6. */
const CARD_MIN = 208;
const CARD_GAP = 16;
const MAX_CARDS = 6;

const isWho = (value: unknown): value is HomeWho => value === "everyone" || value === "people" || value === "agents";

/** Says the person saw Home (features/files/home/seen.ts): after 5 seconds on screen, then every 5 minutes, and when they open something. */
function useHomeSeen(workspaceId: string): () => void {
  const timer = useRef<ReturnType<typeof startSeenTimer> | null>(null);
  useEffect(() => {
    const ping = () => void markHomeSeen(workspaceId).catch(() => undefined);
    const seen = startSeenTimer(ping, { now: () => Date.now(), setTimeout: (callback, ms) => window.setTimeout(callback, ms), clearTimeout: (handle) => window.clearTimeout(handle as number) }, document.visibilityState === "visible");
    timer.current = seen;
    const onVisibility = () => seen.setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      seen.stop();
      timer.current = null;
    };
  }, [workspaceId]);
  return useCallback(() => timer.current?.interacted(), []);
}

/** How many cards fit in the row, measured as it lays out. */
function useCardColumns(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(4);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const fit = Math.floor((entry.contentRect.width + CARD_GAP) / (CARD_MIN + CARD_GAP));
      setColumns(Math.max(1, Math.min(MAX_CARDS, fit)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, columns];
}

const hasFiles = (state: TreeState) => {
  for (const node of state.nodes.values()) if (node.kind === "file") return true;
  return false;
};

export function FilesHome() {
  const { workspace, me } = useActiveWorkspace();
  const navigate = useNavigate();
  const state = useTreeState();
  const session = useWorkspaceStorage();
  const home = useQuery(filesHomeQuery(workspace.id));
  const { byRoot } = useTeamsByRoot();
  const seen = useHomeSeen(workspace.id);
  const now = useNow(60_000);
  const [who, setWho] = useStoredState<HomeWho>("otterflo.files.home.who", "everyone", isWho);
  // An agent another agent started says so (features/swarms): its run's lead.
  const leadOf = useRunLeads(useMemo(() => (home.data?.changes ?? []).map((change) => (change.by.agent ? change.by.runId : null)), [home.data]));
  return (
    <FilesHomeView
      leadOf={leadOf}
      workspaceName={workspace.name}
      me={me.user.id}
      state={state}
      storage={session?.storage ?? null}
      workspaceId={workspace.id}
      byRoot={byRoot}
      home={home.data ?? null}
      loading={!state.loaded || home.isPending}
      error={home.isError}
      onRetry={() => void home.refetch()}
      now={new Date(now)}
      who={who}
      onWho={setWho}
      onNewChat={() => void navigate(at.chats())}
      onSeen={seen}
      onOpen={(file) => {
        if (file.gone) return;
        seen();
        void navigate(at.file({ id: file.nodeId, name: file.name }));
      }}
      onReview={(runId) => {
        seen();
        openRunSheet({ runId });
      }}
    />
  );
}

export interface FilesHomeViewProps {
  workspaceName: string;
  /** The person reading. */
  me: string;
  state: TreeState;
  /** What previews read with; null shows each file's icon. */
  storage: StorageClient | null;
  workspaceId: string;
  byRoot: ReadonlyMap<string, Team>;
  home: FilesHomeData | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  now: Date;
  who: HomeWho;
  onWho: (who: HomeWho) => void;
  onNewChat: () => void;
  /** A link on Home was followed: Home was seen. */
  onSeen: () => void;
  /** Opens a file from a click on a row itself. */
  onOpen: (file: HomeFile) => void;
  /** Opens a run's review (the run sheet). */
  onReview: (runId: string) => void;
  /** A run's lead's agent, when another agent started its agent ("OpenCode, started by Claude Code for you"). */
  leadOf?: (runId: string | null | undefined) => { name: string } | null;
}

/** Home as it shows: data in, nothing fetched here, so every state can be drawn on its own (`/dev/files-home`). */
export function FilesHomeView(props: FilesHomeViewProps) {
  const { home, state, now, who } = props;
  const [showAll, setShowAll] = useState(false);
  const rows = useMemo(() => (home ? homeRows(home, state) : []), [home, state]);
  const shown = useMemo(() => filterRows(rows, who), [rows, who]);
  const source: PreviewSource = { storage: props.storage, workspaceId: props.workspaceId, state };

  const header = (
    <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border pr-4 pl-6">
      <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">Home</h1>
      <Button variant="outline" size="sm" onClick={props.onNewChat}>
        <HugeiconsIcon icon={Message01Icon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
        New chat
      </Button>
    </header>
  );

  // A workspace with no files yet: the three ways in, for General.
  const general = useMemo(() => childrenOf(state, null).find((root) => props.byRoot.get(root.id)?.isGeneral) ?? null, [state, props.byRoot]);
  if (state.loaded && general && !hasFiles(state)) {
    return (
      <section aria-label="Home" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {header}
        <FirstRun folder={general} team={props.byRoot.get(general.id)} title={`Welcome to ${props.workspaceName}`} />
      </section>
    );
  }

  return (
    <section aria-label="Home" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {header}
      <div className="@container flex min-h-0 flex-1 flex-col gap-9 overflow-y-auto px-8 pt-7 pb-6">
        {props.loading ? (
          <HomeSkeleton />
        ) : (
          <>
            <JumpBackIn suggestions={home?.suggestions ?? []} me={props.me} since={home?.since ?? null} now={now} source={source} onOpen={props.onSeen} />
            <section aria-labelledby="files-home-since" className="flex flex-col gap-2">
              <div className="flex h-6 shrink-0 items-center gap-2">
                <h2 id="files-home-since" className="text-sm font-semibold">
                  Since you were here
                </h2>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{home ? sinceText(home.since, now) : null}</span>
                <Tabs value={who} onValueChange={(value) => isWho(value) && props.onWho(value)}>
                  <TabsList aria-label="Whose changes">
                    <TabsTrigger value="everyone">Everyone</TabsTrigger>
                    <TabsTrigger value="people">People</TabsTrigger>
                    <TabsTrigger value="agents">Agents</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              {props.error ? (
                <div className="flex items-center gap-3 border-t border-border px-2 py-3 text-xs text-muted-foreground">
                  Can't load what changed.
                  <Button size="sm" variant="outline" onClick={props.onRetry}>
                    Try again
                  </Button>
                </div>
              ) : shown.length === 0 ? (
                <p className="border-t border-border px-2 py-3 text-xs text-muted-foreground">{emptyNote(who, home?.since ?? null)}</p>
              ) : (
                <>
                  <ul aria-label="Changes" className="flex flex-col">
                    {(showAll ? shown : shown.slice(0, FIRST_ROWS)).map((row) => (
                      <ChangeRow
                        key={row.key}
                        row={row}
                        me={props.me}
                        now={now}
                        byRoot={props.byRoot}
                        onOpen={props.onOpen}
                        onSeen={props.onSeen}
                        onReview={props.onReview}
                        lead={row.actor.kind === "agent" ? (props.leadOf?.(row.run?.id) ?? null) : null}
                      />
                    ))}
                  </ul>
                  {!showAll && shown.length > FIRST_ROWS ? (
                    <button
                      type="button"
                      onClick={() => setShowAll(true)}
                      className="flex h-8 items-center border-t border-border pr-2 pl-10 text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
                    >
                      Show {shown.length - FIRST_ROWS} more
                    </button>
                  ) : home?.more ? (
                    <p className="border-t border-border py-2 pl-10 text-xs text-muted-foreground">Older changes aren't listed here.</p>
                  ) : null}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </section>
  );
}

function emptyNote(who: HomeWho, since: string | null): string {
  const when = since ? "since you were here" : "in the last 7 days";
  if (who === "people") return `Nobody changed anything ${when}.`;
  if (who === "agents") return `No agent changed anything ${when}.`;
  return since ? "Nothing new since you were here." : "Nothing changed in the last 7 days.";
}

// Jump back in ------------------------------------------------------------------------------

function JumpBackIn({
  suggestions,
  me,
  since,
  now,
  source,
  onOpen,
}: {
  suggestions: readonly HomeSuggestion[];
  me: string;
  since: string | null;
  now: Date;
  source: PreviewSource;
  /** A card was opened: Home was seen. */
  onOpen: () => void;
}) {
  const [grid, columns] = useCardColumns();
  const { state } = source;
  // As many as the row holds; the newest files others changed fill it when there are fewer suggestions.
  const cards = useMemo(() => homeCards(suggestions, state, { me, minimum: columns, limit: columns }), [suggestions, state, me, columns]);
  return (
    <section aria-labelledby="files-home-jump" className="flex flex-col gap-3">
      <div className="flex h-6 shrink-0 items-center">
        <h2 id="files-home-jump" className="text-sm font-semibold">
          Jump back in
        </h2>
      </div>
      <div ref={grid} className="grid gap-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {cards.length === 0 ? (
          <p className="col-span-full text-xs text-muted-foreground">Files you and your agents work on show up here.</p>
        ) : (
          cards.map((card) => <FileCard key={card.file.nodeId} card={card} since={since} now={now} source={source} onOpen={onOpen} />)
        )}
      </div>
    </section>
  );
}

function FileCard({ card, since, now, source, onOpen }: { card: HomeCard; since: string | null; now: Date; source: PreviewSource; onOpen: () => void }) {
  const reason = reasonText(card, { since, now });
  return (
    <Link {...at.file({ id: card.file.nodeId, name: card.file.name })} onClick={onOpen} className="group flex min-w-0 flex-col gap-2.5 outline-none" aria-label={`${card.file.name}: ${reason}`}>
      <CardPreview card={card} source={source} className="group-hover:border-border-focus/60 group-focus-visible:border-border-focus" />
      <span className="flex min-w-0 flex-col gap-0.5 px-0.5">
        <span className="flex h-[18px] min-w-0 items-center gap-1.5">
          <span className="flex size-3.5 shrink-0 items-center justify-center [&>svg]:size-3.5">
            {card.file.kind === "design" ? <DesignIcon /> : <FileIcon name={card.file.name} mediaType={card.file.mediaType} />}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{card.file.name}</span>
        </span>
        <span className="flex h-4 min-w-0 items-center gap-1.5 pl-5 text-xs text-muted-foreground">
          <ReasonMark card={card} />
          <span className="min-w-0 truncate">{reason}</span>
        </span>
      </span>
    </Link>
  );
}

/** Who a card's reason is about: the agent's wand, or the person's initials. Nothing for the person's own edits. */
function ReasonMark({ card }: { card: HomeCard }) {
  if (card.reason === "edited" || !card.by) return null;
  if (card.by.agent) return <AgentTile size="xs" label={card.by.agent.name} />;
  return (
    <Avatar size="2xs" aria-label={card.by.name}>
      <AvatarFallback>{initials(card.by.name)}</AvatarFallback>
    </Avatar>
  );
}

// Since you were here -----------------------------------------------------------------------

function ActorMark({ actor }: { actor: HomeActor }) {
  if (actor.kind === "agent") return <AgentTile size="sm" label={actor.agent.name} />;
  return (
    <Avatar size="xs" aria-hidden>
      <AvatarFallback>{initials(actor.name)}</AvatarFallback>
    </Avatar>
  );
}

function FileChip({ file, onSeen }: { file: HomeFile; onSeen: () => void }) {
  const icon = file.kind === "design" ? <DesignIcon /> : <FileIcon name={file.name} mediaType={file.mediaType} />;
  const body = (
    <>
      <span className="flex size-3 shrink-0 items-center justify-center [&>svg]:size-3">{icon}</span>
      <span className={cn("max-w-40 truncate", file.gone && "text-muted-foreground line-through")}>{file.name}</span>
    </>
  );
  const chip = "flex h-5 shrink-0 items-center gap-1 rounded-md border border-border bg-muted px-1.5 text-xs text-foreground";
  if (file.gone) return <span className={chip}>{body}</span>;
  return (
    <Link
      {...at.file({ id: file.nodeId, name: file.name })}
      className={cn(chip, "outline-none hover:border-border-focus/60 focus-visible:border-border-focus")}
      onClick={(event) => {
        event.stopPropagation();
        onSeen();
      }}
    >
      {body}
    </Link>
  );
}

function WhereMark({ rootId, byRoot }: { rootId: string; byRoot: ReadonlyMap<string, Team> }) {
  const team = byRoot.get(rootId);
  if (team) return <TeamFolderSquare team={team} size={14} />;
  if (isMyFilesRoot({ id: rootId, parentId: null })) return <MyFilesSquare size={14} />;
  return null;
}

function ChangeRow({
  row,
  me,
  now,
  byRoot,
  onOpen,
  onSeen,
  onReview,
  lead,
}: {
  row: HomeRow;
  me: string;
  now: Date;
  byRoot: ReadonlyMap<string, Team>;
  /** Opens a file from a click on the row itself. */
  onOpen: (file: HomeFile) => void;
  /** A link on the row was followed: Home was seen. */
  onSeen: () => void;
  onReview: (runId: string) => void;
  /** Its run's lead's agent, when another agent started this one. */
  lead?: { name: string } | null;
}) {
  const first = row.files[0]!;
  const single = row.files.length === 1;
  const agent = row.actor.kind === "agent";
  const forPerson = forWhom(row.actor, me);
  const others = othersText(row.others);
  const team = byRoot.get(first.rootId);
  const where = whereText(first.path, team?.name ?? (isMyFilesRoot({ id: first.rootId, parentId: null }) ? "My files" : null));
  const state = runStateView(row.run, me);
  // The whole row opens its file with a click; the keyboard has the summary's button.
  const onRowClick = (event: MouseEvent) => {
    if ((event.target as HTMLElement).closest("button, a")) return;
    onOpen(first);
  };

  // "Claude Code for you changed plan.md", "Jordan Lee and Sam Taylor edited brief", "Sam Taylor added 6 photos".
  const summary: ReactNode = (
    <>
      <span className={cn("font-semibold", agent ? "text-agent-foreground" : "text-foreground")}>{actorName(row.actor, me)}</span>
      {lead ? <span className="text-muted-foreground">{`, started by ${lead.name}`}</span> : null}
      {forPerson ? <span className="text-muted-foreground">{` ${forPerson}${lead ? "," : ""}`}</span> : null}
      {others ? ` ${others}` : null}
      {` ${rowAction(row)}`}
      {single ? <span className={cn("font-medium", first.gone && "line-through")}>{` ${first.name}`}</span> : null}
    </>
  );

  return (
    <li
      onClick={onRowClick}
      className={cn("flex h-9 shrink-0 cursor-default items-center gap-3 border-t border-border px-2 text-sm", !first.gone && "hover:bg-accent/60")}
    >
      <span className="flex size-5 shrink-0 items-center justify-center">
        <ActorMark actor={row.actor} />
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {first.gone ? (
          <span className="max-w-full min-w-0 shrink-0 truncate whitespace-pre text-foreground">{summary}</span>
        ) : (
          <Link
            {...at.file({ id: first.nodeId, name: first.name })}
            onClick={onSeen}
            className="max-w-full min-w-0 shrink-0 truncate whitespace-pre text-foreground outline-none hover:underline focus-visible:underline"
          >
            {summary}
          </Link>
        )}
        {!single ? (
          <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
            {row.files.slice(0, 2).map((file) => (
              <FileChip key={file.nodeId} file={file} onSeen={onSeen} />
            ))}
            {row.files.length > 2 ? <span className="shrink-0 text-xs font-medium text-muted-foreground">+{row.files.length - 2}</span> : null}
          </span>
        ) : null}
        {row.comment ? (
          <span className="flex h-5 min-w-0 items-center truncate rounded-md border border-border bg-muted px-1.5 text-xs text-muted-foreground">“{row.comment.body}”</span>
        ) : null}
      </span>
      <span className="hidden w-[196px] shrink-0 items-center gap-1.5 @3xl:flex">
        <WhereMark rootId={first.rootId} byRoot={byRoot} />
        <span className="min-w-0 truncate text-xs text-muted-foreground">{where}</span>
      </span>
      <span className="w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{whenText(row.at, now)}</span>
      <span className="flex w-[148px] shrink-0 items-center justify-end gap-1.5">
        {state?.kind === "working" ? (
          <>
            <HalftoneSea state="working" size="row" label="An agent is working" />
            <span className="text-xs font-medium text-tint-foreground">Working</span>
          </>
        ) : state?.kind === "waiting" ? (
          <>
            {state.working ? <HalftoneSea state="working" size="row" label="An agent is waiting" /> : null}
            <span className="truncate text-xs font-medium text-warning">{state.text}</span>
          </>
        ) : state?.kind === "review" ? (
          <Button size="sm" variant="outline" onClick={() => onReview(row.run!.id)}>
            Review
          </Button>
        ) : state?.kind === "done" ? (
          <>
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-xs text-muted-foreground">{state.text}</span>
          </>
        ) : null}
      </span>
    </li>
  );
}

// Loading -----------------------------------------------------------------------------------

/** Skeletons in Home's shape: a row of cards, then the list. */
function HomeSkeleton() {
  const [grid, columns] = useCardColumns();
  return (
    <div aria-busy="true" aria-label="Loading Home" className="flex flex-col gap-9">
      <div className="flex flex-col gap-3">
        <Skeleton className="h-2.5 w-24" />
        <div ref={grid} className="grid gap-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {Array.from({ length: columns }, (_, index) => (
            <div key={index} className="flex flex-col gap-2.5">
              <Skeleton className="h-[176px] rounded-xl" />
              <Skeleton className="h-2.5 w-32" />
              <Skeleton className="ml-5 h-2 w-24" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-2.5 w-32" />
        <div className="flex flex-col">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="flex h-9 items-center gap-3 border-t border-border px-2">
              <Skeleton className="size-5" />
              <Skeleton className={cn("h-2.5", index % 2 ? "w-64" : "w-80")} />
              <span className="flex-1" />
              <Skeleton className="hidden h-2.5 w-32 @3xl:block" />
              <Skeleton className="h-2.5 w-10" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
