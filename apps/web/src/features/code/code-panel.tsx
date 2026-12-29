import { useEffect, useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { Tag } from "@otterflo/ui/components/tag";
import { TeamBoxRow } from "@otterflo/ui/components/team-box";
import { Book02Icon, CheckmarkCircle02Icon, Folder01Icon, FolderOpenIcon, GitPullRequestIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useTeamsByRoot } from "@/features/files/use-teams";
import type { RepoMount } from "@/features/github/types";
import type { RunningRow } from "@/features/runs/running";
import { useRunning } from "@/features/runs/use-running";
import { ActivitySidePanel, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { PanelError, PanelNote, TeamBoxesLoading } from "@/features/side-panel/panel-state";
import { usePanelOpen } from "@/features/side-panel/panel-tree";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { TeamFolders } from "@/features/side-panel/team-folders";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { LIST_NAMES, openCount, openIn, panelRows, rowState, type CodeChange, type RowState, type UnreadReason } from "./list";
import { NewChangeRow } from "./new-change";
import { useChangeChat } from "./own-chat";
import { changeTarget, isChange, useCodePlace, type CodePlace } from "./place";
import { isConnected, unreadWords, useRepos } from "./repos";
import { SeePlugins } from "./see-plugins";
import { PANEL_ROWS, reposOf } from "./start";
import { useChanges, useLiveChanges } from "./use-changes";
import { runToShow } from "./working-on";

/**
 * Code's side panel: "+ New change", the lists, then the team folders that hold a repository, each with its
 * repositories and what is open in them. The numbers and the rows are one answer of the API's, which asks
 * GitHub once for a repository and never for a change.
 */
export function CodeSidePanel() {
  const { workspace } = useActiveWorkspace();
  const { repos } = useRepos(workspace.id);
  const { rows, counts } = useChanges(workspace.id, "open");
  useLiveChanges(workspace.id);
  const place = useCodePlace();
  const { setAll } = useFolds();
  // A change that is open belongs to the list it is in, so that list is marked too.
  const inOpen = place.list === "open" || rows.some((change) => isChange(change, place.change));
  return (
    <ActivitySidePanel
      activity="code"
      title={<span className="truncate">Code</span>}
      menu={(sectionItems) => (
        <>
          <DropdownMenuItem onClick={() => setAll([...new Set(repos.map(({ teamId }) => teamId)), ...repos.map(({ id }) => id)])}>
            <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.5} />
            Expand all team folders
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setAll([])}>
            <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} />
            Collapse all team folders
          </DropdownMenuItem>
          {sectionItems}
          <DropdownMenuSeparator />
          <RefreshMenuItem />
        </>
      )}
      pinned={
        <PinnedRows>
          <NewChangeRow />
          <PinnedRow className="not-first:mt-3.5" label={LIST_NAMES.open} icon={GitPullRequestIcon} selected={inOpen} aria-current={currentIn(place, "open", inOpen)} trailing={openCount(counts)} render={<Link {...at.changes("open")} />} />
          <PinnedRow label={LIST_NAMES.merged} icon={CheckmarkCircle02Icon} selected={place.list === "merged"} trailing={counts?.merged ? counts.merged.toLocaleString("en-US") : null} render={<Link {...at.changes("merged")} />} />
          <PinnedRow label="Repositories" icon={Book02Icon} selected={place.list === "repositories"} trailing={repos.length || null} render={<Link {...at.repositories()} />} />
        </PinnedRows>
      }
      sections={CODE_SECTIONS}
    />
  );
}

/** The page itself, or only the list that the page is in. */
const currentIn = (place: CodePlace, list: CodePlace["list"], marked: boolean) => (place.list === list ? "page" : marked ? "true" : undefined);

/** At most this many repositories are open until the person opens or closes one themselves. */
const OPEN_AT_FIRST = 5;

/** Which folders and repositories are open, by id: at first those where something happened last, or only the folders when nothing did. */
function useFolds() {
  const { workspace } = useActiveWorkspace();
  const { repos } = useRepos(workspace.id);
  const { rows } = useChanges(workspace.id, "open");
  const defaults = useMemo(() => {
    const busy = [...new Set(rows.map(({ mountId }) => mountId))].slice(0, OPEN_AT_FIRST);
    const teams = repos.filter(({ id }) => busy.length === 0 || busy.includes(id)).map(({ teamId }) => teamId);
    return [...new Set([...teams, ...busy])];
  }, [rows, repos]);
  const [open, set, setAll] = usePanelOpen("code", workspace.id, defaults);
  return { open, set, setAll };
}

function TeamFolderRows() {
  const { workspace } = useActiveWorkspace();
  const { repos, loaded, failed, retry } = useRepos(workspace.id);
  const { rows, counts, unread, query } = useChanges(workspace.id, "open");
  const { rows: runs } = useRunning();
  const { byRoot } = useTeamsByRoot();
  const place = useCodePlace();
  const { open, set } = useFolds();

  // A change or a repository that opens on the page is in sight in the panel. Not before the list is read: what is open at first comes from it.
  const viewed = repos.find(({ id }) => id === place.mountId);
  const settled = !query.isPending;
  const ofChange = place.change !== null;
  useEffect(() => {
    if (!viewed || !settled) return;
    if (!open.has(viewed.teamId)) set(viewed.teamId, true);
    if (ofChange && !open.has(viewed.id)) set(viewed.id, true);
  }, [viewed?.id, settled, ofChange]);

  if (failed) return <PanelError what="the repositories" onRetry={retry} />;
  if (!loaded) {
    return (
      <div className="px-2">
        <TeamBoxesLoading label="Loading the repositories" />
      </div>
    );
  }
  const idsIn = (teamId: string) => reposOf(repos, teamId).map(({ id }) => id);
  const listOf = (repo: RepoMount) => {
    const known = rows.filter(({ mountId }) => mountId === repo.id);
    const total = counts?.byMount[repo.id] ?? known.length;
    // The first answer holds the newest of all repositories. One with more than are in it is read by itself, once it is open.
    const whole = !query.hasNextPage || known.length >= total;
    return <OpenChanges repo={repo} known={known} total={total} whole={whole} missing={unread.find(({ mountId }) => mountId === repo.id)?.reason ?? null} runs={runs} place={place} />;
  };
  return (
    <TeamFolders
      folders={[...byRoot.values()].filter((team) => repos.some(({ teamId }) => teamId === team.id))}
      count={(team) => openIn(counts, idsIn(team.id))}
      open={open}
      onToggle={set}
      rows={(team) =>
        reposOf(repos, team.id).map((repo) => (
          <Repository
            key={repo.id}
            repo={repo}
            count={openIn(counts, [repo.id])}
            open={open.has(repo.id)}
            onToggle={() => set(repo.id, !open.has(repo.id))}
            selected={place.mountId === repo.id && !place.change}
          >
            {listOf(repo)}
          </Repository>
        ))
      }
    />
  );
}

/** A repository: its name leads to its own page, its chevron opens it in place. */
function Repository({ repo, count, open, onToggle, selected, children }: { repo: RepoMount; count: string | null; open: boolean; onToggle: () => void; selected: boolean; children: React.ReactNode }) {
  const off = !isConnected(repo);
  return (
    <>
      <TeamBoxRow
        label={repo.name}
        icon={<ColorIcon name="repo" className={off ? "opacity-60" : undefined} />}
        open={open}
        onToggle={onToggle}
        count={count}
        tag={
          off ? (
            <Tag tone="gray" size="row">
              Not connected
            </Tag>
          ) : undefined
        }
        selected={selected}
        aria-current={selected ? "page" : undefined}
        // Its changes' addresses start with its own: only one of them is the page.
        render={<Link {...at.repo({ id: repo.id, repo: repo.name })} activeOptions={{ exact: true }} />}
        className={off ? "text-muted-foreground" : undefined}
      />
      {open ? children : null}
    </>
  );
}

/** What is open in a repository, at most five of them. */
function OpenChanges({
  repo,
  known,
  total,
  whole,
  missing,
  runs,
  place,
}: {
  repo: RepoMount;
  /** Those that are in the first answer. */
  known: readonly CodeChange[];
  /** How many there are. */
  total: number;
  /** They are all known. */
  whole: boolean;
  missing: UnreadReason | null;
  runs: readonly RunningRow[];
  place: CodePlace;
}) {
  const { workspace } = useActiveWorkspace();
  const all = useChanges(workspace.id, "open", { mountId: repo.id, enabled: !whole });
  const changeChat = useChangeChat();
  const changes = whole || !all.query.isSuccess ? known : all.rows;
  const viewed = changes.find((change) => isChange(change, place.change));
  const shown = panelRows(changes, (change) => rowState(change, runs), PANEL_ROWS, (change) => change === viewed);
  return (
    <>
      {shown.length > 0 ? (
        <ul aria-label={`Open changes in ${repo.name}`} className="flex flex-col">
          {shown.map((change) => (
            <li key={change.id}>
              <ChangeRow change={change} runs={runs} selected={change === viewed} chat={changeChat(change.chatId, viewed?.chatId)} />
            </li>
          ))}
        </ul>
      ) : null}
      {total > shown.length ? <TeamBoxRow level={2} label="See all" render={<Link {...at.changes("open")} search={{ repo: repo.id } as never} />} className="text-muted-foreground" /> : null}
      {missing ? (
        <RowNote>
          {unreadWords(repo, missing)} {missing === "disconnected" ? <SeePlugins /> : null}
        </RowNote>
      ) : shown.length === 0 ? (
        <RowNote>Nothing open</RowNote>
      ) : null}
    </>
  );
}

/** Quiet words under the names of a repository's rows. */
const RowNote = ({ children }: { children: React.ReactNode }) => (
  <PanelNote boxed className="pl-[63px]">
    {children}
  </PanelNote>
);

/** The amber word and the dots of a row are at its end: what waits for the reader, an agent at work, or that it can be merged. */
function ChangeRow({ change, runs, selected, chat }: { change: CodeChange; runs: readonly RunningRow[]; selected: boolean; chat: { chat?: string } }) {
  const target = changeTarget(change);
  const state = rowState(change, runs);
  return (
    <TeamBoxRow
      level={2}
      label={change.title}
      render={target ? <Link {...target} search={chat as never} /> : undefined}
      selected={selected}
      aria-current={selected ? "page" : undefined}
      working={state === "working" ? `${runToShow(runs, change)?.agentName ?? "An agent"} is working on this` : false}
      tag={state ? STATE_TAG[state] : undefined}
      className="text-xs leading-5"
    />
  );
}

const STATE_TAG: Record<RowState, React.ReactNode> = {
  asks: (
    <Tag tone="amber" size="row">
      Waiting for you
    </Tag>
  ),
  working: undefined,
  ready: (
    <Tag tone="green" size="row" label="Ready to merge">
      Ready
    </Tag>
  ),
};

const CODE_SECTIONS: readonly SidePanelSection[] = [
  {
    id: "teamspaces",
    label: "Team Folders",
    Body: TeamFolderRows,
    // Only once it is known that there is no repository.
    useVisible: () => {
      const { workspace } = useActiveWorkspace();
      const { repos, nothing, loaded } = useRepos(workspace.id);
      const { byRoot } = useTeamsByRoot();
      return nothing === null && (!loaded || (repos.length > 0 && (byRoot.size === 0 || [...byRoot.values()].some((team) => repos.some(({ teamId }) => teamId === team.id)))));
    },
    useLatest: () => {
      const { workspace } = useActiveWorkspace();
      const newest = useChanges(workspace.id, "open").rows[0];
      return newest ? Date.parse(newest.at) || null : null;
    },
  },
];
