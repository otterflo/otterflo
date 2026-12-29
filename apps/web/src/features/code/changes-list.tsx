import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Face } from "@otterflo/ui/components/face";
import { ListRow } from "@otterflo/ui/components/list-row";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { Tag } from "@otterflo/ui/components/tag";
import { AiChat02Icon, ArrowDown01Icon, BubbleChatIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { ChangeTags, changeTags } from "@/features/changes/change-tags";
import { membersQuery } from "@/features/chats/api";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { useNow } from "@/features/chats/use-now";
import { CodePicture } from "@/features/empty/pictures";
import { MoreRows, RowSkeletons, TryAgain } from "@/features/files/home/home-section";
import { useShowMore } from "@/features/files/home/use-show-more";
import type { RunningRow } from "@/features/runs/running";
import { useRunning } from "@/features/runs/use-running";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, urlIn } from "@/lib/links";
import { pageTime } from "@/lib/time";
import { useOpenItem } from "@/shell/use-open-item";
import { byWords } from "./change-view";
import { LIST_NAMES, rowState, type CodeChange, type ListState } from "./list";
import { ListPage } from "./list-page";
import { CopyLinkItem, GithubItem, itemIcon } from "./menu-items";
import { NewChange } from "./new-change";
import { NoCodePage } from "./no-code";
import { useChangeChat } from "./own-chat";
import { changeTarget } from "./place";
import { usePointedRow } from "./pointed-row";
import { unreadWords, useRepos } from "./repos";
import { SeePlugins } from "./see-plugins";
import { useChanges, useLiveChanges } from "./use-changes";
import { runToShow } from "./working-on";

/** Every open change in the repositories somebody can open, newest first: people's own too. */
export const OpenChanges = () => <Changes state="open" />;
/** What was made in Otterflo and merged. A repository's own page has the rest. */
export const MergedChanges = () => <Changes state="merged" />;

/** How many rows show at first, and come with each press of "Show more". */
const ROWS = 25;

function Changes({ state }: { state: ListState }) {
  const { workspace } = useActiveWorkspace();
  const { repos, loaded, nothing } = useRepos(workspace.id);
  const search = useSearch({ strict: false }) as { repo?: string };
  // One that was taken out of Files hides nothing.
  const only = repos.find(({ id }) => id === search.repo) ?? null;
  const { query, rows, unread } = useChanges(workspace.id, state, { mountId: only?.id ?? null, enabled: loaded });
  useLiveChanges(workspace.id);
  const { shown, list, more } = useShowMore(rows, ROWS, ROWS);

  // The next answer is there before somebody asks for its rows.
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = query;
  const short = rows.length - shown.length < ROWS;
  useEffect(() => {
    if (short && hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [short, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  if (nothing) return <NoCodePage why={nothing} />;
  const name = LIST_NAMES[state];
  const missing = unread.filter(({ mountId }) => !only || mountId === only.id);
  return (
    <ListPage name={name} actions={repos.length > 1 ? <RepoFilter repos={repos} only={only} state={state} /> : null}>
      {missing.length > 0 ? (
        <ul className="flex flex-col gap-0.5 px-1 text-xs text-muted-foreground">
          {missing.map(({ mountId, reason }) => {
            const repo = repos.find(({ id }) => id === mountId);
            return repo ? (
              <li key={mountId}>
                <span className="text-foreground">{repo.name}</span> · {unreadWords(repo, reason)} {reason === "disconnected" ? <SeePlugins /> : null}
              </li>
            ) : null;
          })}
        </ul>
      ) : null}
      {query.isError && rows.length === 0 ? (
        <TryAgain onRetry={() => void query.refetch()}>Can't load the changes.</TryAgain>
      ) : query.isPending ? (
        <RowSkeletons count={6} />
      ) : rows.length === 0 ? (
        <NothingHere state={state} />
      ) : (
        <div className="flex flex-col">
          {state === "merged" ? <p className="px-1 pb-1 text-xs text-muted-foreground">Made in Otterflo.</p> : null}
          <Rows changes={shown} list={list} name={name} />
          {more ? (
            <MoreRows onClick={more} />
          ) : isFetchNextPageError ? (
            <TryAgain onRetry={() => void fetchNextPage()}>Can't load the rest.</TryAgain>
          ) : hasNextPage ? (
            <RowSkeletons count={3} />
          ) : null}
        </div>
      )}
    </ListPage>
  );
}

function NothingHere({ state }: { state: ListState }) {
  if (state === "merged") return <EmptyState picture={<CodePicture />} title="Nothing merged yet" className="py-24" />;
  return (
    <EmptyState
      picture={<CodePicture />}
      title="Nothing open right now"
      className="py-24"
      action={
        <NewChange>
          {(onOpen) => (
            <Button size="page" onClick={onOpen}>
              New change
            </Button>
          )}
        </NewChange>
      }
    />
  );
}

/** "All repositories", or one of them. The address says which, so it can be sent to somebody. */
function RepoFilter({ repos, only, state }: { repos: ReadonlyArray<{ id: string; name: string }>; only: { id: string; name: string } | null; state: ListState }) {
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="max-w-56" />}>
        <span className="truncate">{only?.name ?? "All repositories"}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" aria-hidden className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuRadioGroup
          value={only?.id ?? ""}
          onValueChange={(id: string) => void navigate({ ...at.changes(state), search: ((before: object) => ({ ...before, repo: id || undefined })) as never, replace: true })}
        >
          <DropdownMenuRadioItem value="" closeOnClick>All repositories</DropdownMenuRadioItem>
          {repos.map((repo) => (
            <DropdownMenuRadioItem key={repo.id} value={repo.id} closeOnClick>
              <span className="truncate">{repo.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The rows, and which of them somebody points at to ask about it. */
function Rows({ changes, list, name }: { changes: readonly CodeChange[]; list: React.Ref<HTMLUListElement>; name: string }) {
  const { workspace, me } = useActiveWorkspace();
  const { rows: runs } = useRunning();
  const people = useQuery(membersQuery(workspace.id)).data;
  const minute = useNow(60_000);
  const now = useMemo(() => new Date(minute), [minute]);
  const pointed = usePointedRow(changes, ({ id }) => id, aboutOf);
  return (
    <ul ref={list} aria-label={name}>
      {changes.map((each) => (
        <li key={each.id}>
          <Row
            change={each}
            me={me.user.id}
            picture={people?.find(({ userId }) => userId === each.by.person?.userId)?.image ?? null}
            runs={runs}
            now={now}
            pointed={pointed.isPointed(each)}
            onAsk={() => pointed.ask(each)}
          />
        </li>
      ))}
    </ul>
  );
}

const aboutOf = ({ id, mountId, number, title }: CodeChange) =>
  number === null ? { kind: "branch" as const, id, label: title } : { kind: "pull" as const, id: `${mountId}/${number}`, label: title };

interface RowProps {
  change: CodeChange;
  /** The person reading. */
  me: string;
  /** Of the person who made it. */
  picture: string | null;
  runs: readonly RunningRow[];
  now: Date;
  pointed: boolean;
  onAsk: () => void;
}

export function Row({ change, me, picture, runs, now, pointed, onAsk }: RowProps) {
  const changeChat = useChangeChat();
  const target = changeTarget(change);
  const state = rowState(change, runs);
  const { agent, person } = change.by;
  return (
    <ListRow
      title={change.title}
      picture={agent ? <AgentLogo agent={{ id: agent.id, logo: agent.id }} size={28} /> : <Face aria-hidden name={person?.name ?? "Someone"} picture={picture} />}
      working={state === "working" ? `${runToShow(runs, change)?.agentName ?? "An agent"} is working on this` : false}
      icon={<ColorIcon name="repo" size={14} />}
      note={[change.name, byWords(change.by, me)]}
      tags={
        <>
          {state === "ready" ? (
            <Tag tone="green" label="Ready to merge">
              Ready
            </Tag>
          ) : null}
          <ChangeTags tags={changeTags({ waiting: state === "asks", changes: change.changes })} />
        </>
      }
      time={pageTime(change.at, now)}
      render={target ? <Link {...target} search={changeChat(change.chatId) as never} /> : undefined}
      pointed={pointed}
      onAsk={onAsk}
      menu={<RowMenu change={change} onAsk={onAsk} />}
    />
  );
}

function RowMenu({ change, onAsk }: { change: CodeChange; onAsk: () => void }) {
  const { workspace } = useActiveWorkspace();
  const beside = useChatBeside();
  const opener = useOpenItem();
  const target = changeTarget(change);
  const { chatId, taskId } = change;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<RowButton label={`More for ${change.title}`} />} />
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={onAsk}>
          {itemIcon(AiChat02Icon)}
          Ask about this
        </DropdownMenuItem>
        {taskId ? (
          <DropdownMenuItem onClick={() => opener.open({ kind: "task", id: taskId, title: null })}>
            {itemIcon(BubbleChatIcon)}
            {`Open ${taskId}`}
          </DropdownMenuItem>
        ) : chatId && beside.chat !== chatId ? (
          <DropdownMenuItem onClick={() => beside.show(chatId, { focus: true })}>
            {itemIcon(BubbleChatIcon)}
            Show its chat
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        {change.url ? <GithubItem url={change.url} /> : null}
        {target ? <CopyLinkItem address={() => urlIn(workspace.slug, target)} /> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
