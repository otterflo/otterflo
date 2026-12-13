import { useQuery } from "@tanstack/react-query";
import { AgentLogo } from "@/lib/agents";
import { ItemIcon } from "@/features/icons";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { CheckmarkCircle02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useStoredState } from "@/lib/local-storage";
import type { StorageClient } from "@/lib/storage/client";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, type TreeState } from "@/lib/tree/tree-state";
import { useNow } from "@/features/chats/use-now";
import { SpokenAs } from "@/features/chats/working-word";
import { openRunSheet } from "@/features/runs/run-sheet-store";
import { useToReview } from "@/features/runs/use-review";
import { TeamFolderSquare } from "../file-icon";
import { markerTitle } from "../item-titles";
import { HomeFileMark } from "./file-mark";
import { FirstRun } from "../first-run";
import { MyFilesSquare } from "../from-chats";
import { isMyFilesRoot, MY_FILES } from "../my-files";
import { useTeamsByRoot } from "../use-teams";
import { filesHomeQuery, markHomeSeen, type FilesHome as FilesHomeData, type HomeSuggestion } from "./api";
import { CardPreview, type PreviewSource } from "./home-previews";
import { askDocuments, filterRows, homeCards, homeRows, type HomeActor, type HomeCard, type HomeFile, type HomeRow, type HomeWho } from "./group";
import { actorName, forWhom, othersText, reasonText, rowAction, runStateView, sinceText, whenText, whereText } from "./reasons";
import { CommentChip, RowChips } from "./row-chips";
import { startSeenTimer } from "./seen";
import { useRunLeads } from "@/features/swarms/run-leads";
import { projectsQuery } from "@/features/tasks/queries";
import { AskHero, DAWN_HERO_HEIGHT, GreetingTitle } from "@/features/home/hero";
import { homeSuggestions } from "@/features/home/suggestions";
import { teamProjects, teamspaceCards } from "@/features/home/teamspaces";
import { TeamspacesSection } from "@/features/home/teamspaces-section";
import { useWaiting, WaitingSection } from "@/features/home/waiting-section";
import { greetingLine, greetingParts, itemTitle, kindLabel } from "@/features/home/words";
import { fileTextQuery } from "../content";
import { previewKind } from "./previews";
import { WindowDragRow } from "@/shell/window-chrome";

/*
 * Home (Paper "Home · For everyone", 3QSS-0; W139; contracts/product-api.md, "Files Home"): what
 * the workspace opens to while no file is open. The greeting and the ask box, which starts a chat
 * in the whole workspace or one teamspace, with three suggestions from the person's recent work
 * and the ways to start something; Waiting on you, the Inbox's items that need them, answered in
 * place; Your Team Folders, each with its current project and a status line; Jump back in, the
 * documents they most likely want next, by title, with a preview and its reason; then Since you
 * were here, what changed since their last visit, by people and by agents. No header. A browse
 * page: it fills the width. `?ask=1` focuses the ask box (the side panel's "+ New").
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
  const search = useSearch({ strict: false }) as { ask?: boolean };
  // An agent another agent started says so (features/swarms): its run's lead.
  const leadOf = useRunLeads(useMemo(() => (home.data?.changes ?? []).map((change) => (change.by.agent ? change.by.runId : null)), [home.data]));
  // Review on a run of theirs only while something of it waits: what the run sheet's review shows.
  const toReview = useToReview();
  const reviewWaits = useMemo(() => {
    if (!toReview.ready) return null;
    const agents = new Map((home.data?.runs ?? []).map((run) => [run.id, run.agent.id]));
    return (runId: string) => toReview.waits(runId, agents.get(runId) ?? null);
  }, [toReview, home.data]);
  const top = (
    <HomeTop
      home={home.data ?? null}
      state={state}
      me={me.user.id}
      myName={me.user.name}
      workspaceId={workspace.id}
      workspaceName={workspace.name}
      now={new Date(now)}
      ask={Boolean(search.ask)}
    />
  );
  return (
    <FilesHomeView
      top={top}
      leadOf={leadOf}
      reviewWaits={reviewWaits}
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

/** The newest root at the top of the tree that is the person's Private folder (formerly My files). */
const privateRootOf = (state: TreeState) => childrenOf(state, null).find((root) => isMyFilesRoot(root)) ?? null;

/** Home's top half: the greeting, the ask box, Waiting on you and Your Team Folders. */
function HomeTop({
  home,
  state,
  me,
  myName,
  workspaceId,
  workspaceName,
  now,
  ask,
}: {
  home: FilesHomeData | null;
  state: TreeState;
  me: string;
  myName: string;
  workspaceId: string;
  workspaceName: string;
  now: Date;
  ask: boolean;
}) {
  const teams = useQuery(teamsQuery(workspaceId));
  const projects = useQuery({ ...projectsQuery(workspaceId), retry: false, staleTime: 60_000 });
  const waiting = useWaiting();
  const mine = useMemo(() => (teams.data ?? []).filter((team) => team.isMember), [teams.data]);
  const privateRoot = privateRootOf(state);
  const general = mine.find((team) => team.isGeneral) ?? null;

  const cards = useMemo(() => {
    const waitingByKey = new Map<string, number>();
    for (const card of waiting.cards) if (card.teamKey) waitingByKey.set(card.teamKey, (waitingByKey.get(card.teamKey) ?? 0) + 1);
    return teamspaceCards({
      teams: mine,
      state,
      projects: projects.data ?? [],
      activity: (home?.changes ?? []).map((change) => ({ rootId: change.rootId, path: change.path, at: change.at, byMe: change.by.userId === me && !change.by.agent })),
      comments: (home?.comments ?? []).map((comment) => ({ rootId: comment.rootId, author: comment.author.name, byMe: comment.author.userId === me, at: comment.at })),
      waitingByKey,
      now,
    });
    // `now` moves every minute; the cards follow it.
  }, [mine, state, projects.data, home, me, waiting.cards, now]);

  const suggestions = useMemo(() => {
    const scopes = cards.map((card) => ({ teamId: card.team.id, name: card.team.name, rootId: card.team.rootId }));
    const nameOf = (file: { name: string; path: string }) => itemTitle(file) || file.name;
    return homeSuggestions({
      teams: scopes,
      comments: (home?.comments ?? []).filter((comment) => comment.author.userId !== me).map((comment) => ({ author: comment.author.name, title: nameOf(comment), rootId: comment.rootId })),
      // Items by their titles, never a memory file or one that's gone since (./group.ts).
      documents: askDocuments(home?.suggestions ?? [], state),
      projects: cards.flatMap((card) => (card.project ? [{ name: card.project.name, rootId: card.team.rootId }] : [])),
    });
  }, [cards, home, me, state]);

  // "Otterflo finished the changes in Holiday drop": the newest run of theirs that ended since they were here.
  const finished = useMemo(() => {
    if (!home) return null;
    const rows = homeRows(home, state).filter((row) => row.actor.kind === "agent" && row.actor.userId === me && row.run && row.run.state !== "working" && row.run.state !== "waiting");
    const row = rows[0];
    if (!row || row.actor.kind !== "agent") return null;
    const first = row.files[0]!;
    const folder = commonFolder(row.files);
    const what = row.files.length === 1 ? `the changes to ${first.title}` : folder ? `the changes in ${folder}` : `changes to ${row.files.length} files`;
    return { agent: row.actor.agent.name, what };
  }, [home, state, me]);

  return (
    <>
      <AskHero
        // Three quarters of the scroll area's height, its content centered under the dawn, so the next
        // section peeks into the bottom quarter (the founder, 2026-12-08); a short pane gets the content's height.
        className={DAWN_HERO_HEIGHT}
        dawn
        title={<GreetingTitle {...greetingParts(now, myName)} />}
        line={waiting.loaded ? greetingLine({ waiting: waiting.total, finished }) : "\u00a0"}
        placeholder={(team) => (team ? `What should ${team.name} get done?` : "What do you want to get done?")}
        workspaceName={workspaceName}
        teams={mine}
        suggestions={suggestions}
        canUse={() => null}
        start={{ lead: "Or start a", folderId: privateRoot?.id ?? general?.rootId ?? null, teamId: null }}
        uploadFolderId={privateRoot?.id ?? general?.rootId ?? null}
        focusKey={ask ? "ask" : null}
      />
      <WaitingSection cards={waiting.cards} total={waiting.total} now={now} />
      <TeamspacesSection cards={cards} />
    </>
  );
}

/** The folder every file of a row is in, by name, when they share one. */
function commonFolder(files: ReadonlyArray<{ path: string }>): string | null {
  const parents = new Set(files.map((file) => file.path.slice(0, file.path.lastIndexOf("/"))));
  if (parents.size !== 1) return null;
  const [parent] = [...parents];
  const name = parent!.split("/").filter(Boolean).pop();
  return name ?? null;
}

export interface FilesHomeViewProps {
  /** Home's top half (the ask box, Waiting on you, Your Team Folders); the gallery leaves it out. */
  top?: ReactNode;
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
  /** A link on Home was followed: Home was seen. */
  onSeen: () => void;
  /** Opens a file from a click on a row itself. */
  onOpen: (file: HomeFile) => void;
  /** Opens a run's review (the run sheet). */
  onReview: (runId: string) => void;
  /** A run's lead's agent, when another agent started its agent ("OpenCode, started by Claude Code for you"). */
  leadOf?: (runId: string | null | undefined) => { name: string } | null;
  /** Whether anything of the reader's run still waits for their review (To review); null while unknown. */
  reviewWaits?: ((runId: string) => boolean | null) | null;
}

/** Home as it shows: data in, nothing fetched here, so every state can be drawn on its own (`/dev/files-home`). */
export function FilesHomeView(props: FilesHomeViewProps) {
  const { home, state, now, who } = props;
  const [showAll, setShowAll] = useState(false);
  const rows = useMemo(() => (home ? homeRows(home, state) : []), [home, state]);
  const shown = useMemo(() => filterRows(rows, who), [rows, who]);
  const source: PreviewSource = { storage: props.storage, workspaceId: props.workspaceId, state };

  // A workspace with no files yet: the three ways in, for General.
  const general = useMemo(() => childrenOf(state, null).find((root) => props.byRoot.get(root.id)?.isGeneral) ?? null, [state, props.byRoot]);
  if (state.loaded && general && !hasFiles(state)) {
    return (
      <section aria-label="Home" className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-background">
        <WindowDragRow />
        {props.top ? <div className="flex flex-col gap-11 px-8 pt-10">{props.top}</div> : null}
        <FirstRun folder={general} team={props.byRoot.get(general.id)} title={`Welcome to ${props.workspaceName}`} macApp />
      </section>
    );
  }

  return (
    <section aria-label="Home" className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* The window's top in the Otterflo app: it moves the window. With the dawn it lies over the sky. */}
      <WindowDragRow className={props.top ? "absolute inset-x-0 top-0 z-10 bg-transparent" : undefined} />
      <div className="@container flex min-h-0 flex-1 flex-col gap-11 overflow-y-auto px-8 pt-10 pb-6">
        {props.top}
        {props.loading ? (
          <HomeSkeleton />
        ) : (
          <>
            <JumpBackIn suggestions={home?.suggestions ?? []} me={props.me} since={home?.since ?? null} now={now} source={source} onOpen={props.onSeen} />
            <section aria-labelledby="files-home-since" className="flex flex-col gap-2">
              <div className="flex min-h-6 shrink-0 flex-wrap items-center gap-2">
                <h2 id="files-home-since" className="text-md font-semibold tracking-[-0.015em] whitespace-nowrap">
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
                        reviewWaits={props.reviewWaits ?? null}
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
        <h2 id="files-home-jump" className="text-md font-semibold tracking-[-0.015em]">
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

/**
 * A card's title: a page's first heading (read with its preview, from the same cache), a skill's
 * from its SKILL.md (its `title`, else its folder's name), else its title as the tree gives it.
 */
function useCardTitle(card: HomeCard, source: PreviewSource): string {
  const { file } = card;
  const page = source.storage !== null && (file.kind === "file" || file.kind === "skill") && previewKind(file, card.size) === "page";
  const text = useQuery({
    ...fileTextQuery(source.storage!, source.workspaceId, file.pageId ?? file.nodeId, card.version),
    enabled: page,
    retry: false,
  });
  const read = page ? (text.data?.text ?? null) : null;
  if (file.kind === "skill") return markerTitle({ name: "SKILL.md", path: `${file.path}/SKILL.md` }, read) ?? file.title;
  return file.kind === "file" ? itemTitle(file, read) : file.title;
}

function FileCard({ card, since, now, source, onOpen }: { card: HomeCard; since: string | null; now: Date; source: PreviewSource; onOpen: () => void }) {
  const reason = reasonText(card, { since, now });
  const title = useCardTitle(card, source);
  const kind = kindLabel(card.file);
  return (
    <Link {...at.file({ id: card.file.nodeId, name: card.file.name })} onClick={onOpen} className="group flex min-w-0 flex-col gap-2.5 outline-none" aria-label={`${title}, ${kind}: ${reason}`}>
      <CardPreview card={card} source={source} className="group-hover:border-border-focus/60 group-focus-visible:border-border-focus" />
      <span className="flex min-w-0 flex-col gap-0.5 px-0.5">
        <span className="flex h-[18px] min-w-0 items-center gap-1.5">
          <span className="flex size-3.5 shrink-0 items-center justify-center [&>svg]:size-3.5">
            <ItemIcon nodeId={card.file.iconId ?? card.file.nodeId} size="xs" fallback={<HomeFileMark file={card.file} />} />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{title}</span>
        </span>
        <span className="flex h-4 min-w-0 items-center gap-1.5 pl-5 text-xs text-muted-foreground">
          <ReasonMark card={card} />
          <span className="min-w-0 truncate">
            {kind} · {reason}
          </span>
        </span>
      </span>
    </Link>
  );
}

/** Who a card's reason is about: the agent's mark, or the person's initials. Nothing for the person's own edits. */
function ReasonMark({ card }: { card: HomeCard }) {
  if (card.reason === "edited" || !card.by) return null;
  if (card.by.agent) return <AgentLogo agent={{ id: card.by.agent.id, logo: card.by.agent.id }} size={16} />;
  return (
    <Avatar size="2xs" aria-label={card.by.name}>
      <AvatarFallback>{initials(card.by.name)}</AvatarFallback>
    </Avatar>
  );
}

// Since you were here -----------------------------------------------------------------------

function ActorMark({ actor }: { actor: HomeActor }) {
  if (actor.kind === "agent") return <AgentLogo agent={{ id: actor.agent.id, logo: actor.agent.id }} size={20} />;
  return (
    <Avatar size="xs" aria-hidden>
      <AvatarFallback>{initials(actor.name)}</AvatarFallback>
    </Avatar>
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
  reviewWaits,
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
  reviewWaits: ((runId: string) => boolean | null) | null;
  /** Its run's lead's agent, when another agent started this one. */
  lead?: { name: string } | null;
}) {
  const first = row.files[0]!;
  const single = row.files.length === 1;
  const forPerson = forWhom(row.actor, me);
  const others = othersText(row.others);
  const team = byRoot.get(first.rootId);
  const where = whereText(first.path, team?.name ?? (isMyFilesRoot({ id: first.rootId, parentId: null }) ? MY_FILES : null));
  const state = runStateView(row.run, me, reviewWaits);
  // The whole row opens its file with a click; the keyboard has the summary's button.
  const onRowClick = (event: MouseEvent) => {
    if ((event.target as HTMLElement).closest("button, a")) return;
    onOpen(first);
  };

  // "Claude Code for you changed plan.md", "Jordan Carter and Sam Taylor edited brief", "Sam Taylor added 6 photos".
  const summary: ReactNode = (
    <>
      <span className="font-semibold text-foreground">{actorName(row.actor, me)}</span>
      {lead ? <span className="text-muted-foreground">{`, started by ${lead.name}`}</span> : null}
      {forPerson ? <span className="text-muted-foreground">{` ${forPerson}${lead ? "," : ""}`}</span> : null}
      {others ? ` ${others}` : null}
      {` ${rowAction(row)}`}
      {single ? <span className={cn("font-medium", first.gone && "line-through")}>{` ${first.title}`}</span> : null}
    </>
  );

  return (
    <li
      onClick={onRowClick}
      className={cn("flex min-h-11 shrink-0 cursor-default items-center gap-3 border-t border-border px-2 text-sm", !first.gone && "hover:bg-accent/60")}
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
        {!single ? <RowChips files={row.files} onSeen={onSeen} /> : null}
        {row.comment ? <CommentChip body={row.comment.body} /> : null}
      </span>
      <span className="hidden w-[196px] shrink-0 items-center gap-1.5 @3xl:flex">
        <WhereMark rootId={first.rootId} byRoot={byRoot} />
        <span className="min-w-0 truncate text-xs text-muted-foreground">{where}</span>
      </span>
      <span className="w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{whenText(row.at, now)}</span>
      <span className="flex max-w-[33%] shrink-0 items-center justify-end gap-1.5 @xl:w-[148px]">
        {state?.kind === "working" ? (
          <>
            <HalftoneSea state="working" size="row" label="An agent is working" />
            <span className="min-w-0 truncate text-xs font-medium text-tint-foreground">
              <SpokenAs spoken={state.spoken}>{state.text}</SpokenAs>
            </span>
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
            <div key={index} className="flex h-11 items-center gap-3 border-t border-border px-2">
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
