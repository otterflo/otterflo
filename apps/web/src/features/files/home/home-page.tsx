import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { DROPS_IN_BOX } from "@/features/chats/drops-around";
import { useNow } from "@/features/chats/use-now";
import { HomeBox } from "@/features/home/home-box";
import { greeting, welcome } from "@/features/home/words";
import { FirstThings } from "@/features/onboarding/first-things";
import { SetupList } from "@/features/onboarding/setup-list";
import { useFirstDay } from "@/features/onboarding/use-first-day";
import { runningQuery } from "@/features/runs/api";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import { useTreeState, useTreeSyncStatus, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { useView } from "@/lib/theme/view";
import type { TreeState } from "@/lib/tree/tree-state";
import { WindowDragRow } from "@/shell/window-chrome";
import { useTeamsByRoot } from "../use-teams";
import { chatsAtWork } from "./at-work";
import { changedRows, type ChatsAtWork } from "./changed";
import { ChangedSection } from "./changed-section";
import { homeCards } from "./group";
import type { PreviewSource } from "./home-previews";
import { homeQuery, useHomeUpdates, type HomeWithRepos } from "./home-query";
import { JumpBackIn } from "./jump-back-in";
import { placesOf, type Places } from "./place";
import { useAsked } from "./use-asked";
import { useHomeLinks, type LinkTo } from "./use-home-links";
import { useHomeSeen } from "./use-home-seen";
import { WorkingNow } from "./working-now";

/*
 * Home (contracts/product-api.md, "Files Home"): what the workspace opens to while no file and no chat
 * is open. The greeting and the message box, whose first message starts a chat; Jump back in, the files
 * the person most likely wants next; and what people and agents changed since they were here last. With
 * More detail on, also the agents that work now. One column, no header.
 *
 * On somebody's first day it welcomes them instead (features/onboarding/first-day-rules.ts), with a few
 * first things to ask for under the box. A new company has nothing to go back to yet, so its lists wait.
 */

/** How long what stands under "Working now" waits for that at most. */
const RUNNING_WAIT_MS = 1_000;

/** Pictures of the people in the workspace, by their user id. */
const NO_PICTURES: ReadonlyMap<string, string> = new Map();

export function FilesHome() {
  const { workspace, me } = useActiveWorkspace();
  const state = useTreeState();
  const session = useWorkspaceStorage();
  const sync = useTreeSyncStatus();
  const { byRoot } = useTeamsByRoot();
  const home = useQuery(homeQuery(workspace.id));
  useHomeUpdates(workspace.id);
  const pictures = useQuery({ ...membersQuery(workspace.id), select: picturesOf }).data ?? NO_PICTURES;
  // The list the button in the workspace row has too: read once for all of them.
  const running = useQuery({ ...runningQuery(workspace.id), select: chatsAtWork });
  const detailed = useView() === "detailed";
  const waited = useWaited(RUNNING_WAIT_MS, workspace.id);
  const seen = useHomeSeen(workspace.id);
  const link = useHomeLinks(seen);
  const asked = useAsked();
  const now = useNow(60_000);
  const places = useMemo(() => placesOf(state, byRoot), [state, byRoot]);
  const filesFailed = sync.status === "error" && !state.loaded;
  const changesFailed = home.isError && !home.data;
  const nothing = useMemo(() => (state.loaded && home.data ? !hasFiles(state) && changedRows(home.data, state, me.user.id).length === 0 : undefined), [state, home.data, me.user.id]);
  const { day, held, setup, teams } = useFirstDay({ files: state, nothing, since: home.data?.since, unread: filesFailed || changesFailed });
  return (
    <FilesHomeView
      greeting={day === undefined ? null : day ? welcome(workspace.name, me.user.name) : greeting(new Date(now), me.user.name)}
      box={<HomeBox autoFocus={asked} />}
      firstThings={day ? <FirstThings key={`things ${workspace.id}`} day={day} setup={setup} files={state} teams={teams} /> : null}
      setup={
        workspace.role !== "member" && (setup || day === "empty") && day !== undefined ? (
          <SetupList key={`setup ${workspace.id}`} setup={setup} files={state} teams={teams} canHide={!day} />
        ) : null
      }
      isNew={day === "company" || day === "empty"}
      working={
        detailed ? (
          <WorkingNow key={workspace.id} tree={state} places={places} link={link} onSeen={seen} failed={running.isError && !running.data} onRetry={() => void running.refetch()} />
        ) : null
      }
      workspace={workspace}
      me={me.user.id}
      state={state}
      storage={session?.storage ?? null}
      places={places}
      pictures={pictures}
      home={home.data ?? null}
      chats={running.data ?? {}}
      now={new Date(now)}
      link={link}
      held={held || (detailed && running.isPending && !waited)}
      loading={(!state.loaded && !filesFailed) || (home.isPending && !changesFailed)}
      failed={filesFailed ? "files" : changesFailed ? "changes" : null}
      onRetry={() => {
        if (filesFailed) session?.sync.reconnectNow();
        if (changesFailed) void home.refetch();
      }}
    />
  );
}

const picturesOf = (members: ReadonlyArray<{ userId: string; image: string | null }>) => new Map(members.flatMap(({ userId, image }) => (image ? [[userId, image] as const] : [])));

/** Whether this long has passed since the page came, or since it shows another workspace. */
function useWaited(ms: number, workspaceId: string): boolean {
  const [waited, setWaited] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(workspaceId), ms);
    return () => clearTimeout(timer);
  }, [ms, workspaceId]);
  return waited === workspaceId;
}

const hasFiles = (state: TreeState) => {
  for (const node of state.nodes.values()) if (node.kind === "file") return true;
  return false;
};

export interface FilesHomeViewProps {
  /** "Good morning, Blake", or "Welcome to Acme, Blake". Null while it isn't known which. */
  greeting: string | null;
  /** The message box. */
  box: ReactNode;
  /** A few first things to ask for, on somebody's first day. */
  firstThings?: ReactNode;
  /** "Finish setting up", for the people who run a new workspace. */
  setup?: ReactNode;
  /** A new company, or a workspace with nothing in it: there is nothing to go back to, and nothing changed. */
  isNew?: boolean;
  /** "Working now", for a person who has More detail on. */
  working?: ReactNode;
  workspace: { id: string; name: string };
  /** The person reading. */
  me: string;
  state: TreeState;
  /** What previews and titles are read with; null shows each file's icon and name. */
  storage: StorageClient | null;
  places: Places;
  pictures: ReadonlyMap<string, string>;
  home: HomeWithRepos | null;
  chats: ChatsAtWork;
  now: Date;
  link: LinkTo;
  /** It isn't known yet what comes under the box, such as "Working now": what stands under that waits, so that nothing moves down. */
  held?: boolean;
  loading: boolean;
  /** What couldn't be read: the workspace's files, or only what changed. */
  failed: "files" | "changes" | null;
  onRetry: () => void;
}

/** Home as it shows: data in, nothing fetched here but the files' own text, so every state can be drawn on its own (`/dev/files-home`). */
export function FilesHomeView(props: FilesHomeViewProps) {
  const { workspace, me, state, storage, places, home, now, link, loading, failed, onRetry } = props;
  const source: PreviewSource = useMemo(() => ({ storage, workspaceId: workspace.id, state }), [storage, workspace.id, state]);
  const cards = useMemo(() => homeCards(home?.suggestions ?? [], state, me), [home, state, me]);
  const rows = useMemo(() => (home ? changedRows(home, state, me) : []), [home, state, me]);
  const lists = !props.held && !props.isNew;
  return (
    <section aria-label="Home" {...{ [DROPS_IN_BOX]: "" }} className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* The window's top in the Otterflo app, which moves it. The greeting stands at the same height with it and without it. */}
      <WindowDragRow />
      <div className="@container/page flex min-h-0 flex-1 flex-col overflow-y-auto pt-[72px] [*+&]:pt-6">
        <div className="mx-auto flex w-full max-w-[904px] shrink-0 flex-col px-8 pb-10 @max-[560px]/page:px-5">
          {props.greeting ? (
            <h1 dir="auto" title={props.greeting} className="line-clamp-2 pl-1 text-[28px] leading-9 font-semibold tracking-[-0.02em] wrap-anywhere text-foreground">
              {props.greeting}
            </h1>
          ) : (
            <div className="h-9" />
          )}
          <div className="mt-[18px]">{props.box}</div>
          {props.firstThings}
          {props.working}
          {lists ? (
            <>
              <JumpBackIn cards={loading ? null : cards} source={source} places={places} since={home?.since ?? null} now={now} link={link} failed={failed === "files"} onRetry={onRetry} />
              <ChangedSection
                key={workspace.id}
                rows={loading ? null : rows}
                since={home?.since ?? null}
                older={home?.more ?? false}
                me={me}
                now={now}
                source={source}
                places={places}
                pictures={props.pictures}
                chats={props.chats}
                link={link}
                failed={failed !== null}
                onRetry={onRetry}
              />
            </>
          ) : null}
          {props.setup}
        </div>
      </div>
    </section>
  );
}
