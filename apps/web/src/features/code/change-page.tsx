import { useContext, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useRouterState } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { useEmptyPage } from "@/features/chats/beside/about";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { useNow } from "@/features/chats/use-now";
import { MissingPage } from "@/features/empty/missing-page";
import { useGithubComingBack } from "@/features/github/accounts";
import { mountsQuery, useWatchChatBranch, useWatchTaskBranch } from "@/features/github/api";
import { watchStopText } from "@/features/github/format";
import { applyPullUpdated, errorText, pullFilesQuery, pullKeys, pullPageQuery, pullThreadsQuery, UNKNOWN_RETRIES_MS, usePullApi } from "@/features/github/pull/api";
import { DraftsProvider, PullScope, useDraftStore, usePullScope, useRefresh, type PullWhere } from "@/features/github/pull/context";
import type { PullPage, PullThreads, PullUpdatedEvent } from "@/features/github/pull/types";
import { repoLink } from "@/features/github/repo-place";
import { menuIcon } from "@/features/icons/drawings";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug, urlIn, type Target } from "@/lib/links";
import { useMeEvent } from "@/lib/live/me-events";
import { useView } from "@/lib/theme/view";
import { PageTop } from "@/shell/page-top";
import { SidePanelControlContext } from "@/shell/side-panel-header";
import { useOpenItem } from "@/shell/use-open-item";
import { pullNumber } from "./address";
import { AskTask } from "./ask-task";
import { besideMerge, useAskedToMerge } from "./asked-merge";
import { useChangeActs } from "./change-acts";
import { ChangeColumn, ChangeDocument, FileRowsLoading, NOTHING_OPEN, type ChangeOpen } from "./change-document";
import { ChangeFacts, type AtWork } from "./change-head";
import { ChangeMenu } from "./change-menu";
import { byWords, changeView, offersMerge } from "./change-view";
import type { LinkTo } from "./link-words";
import { LIST_NAMES, listedChange, type CodeChange, type ListState } from "./list";
import { ChangePointing } from "./pointing";
import { useRememberChange } from "./start";
import { useChange } from "./use-change";
import { workWords } from "./working-on";

/**
 * A change's page in Code: `/repos/acme-app-4f0e…/pulls/214`. It reads the pull request, its files and its
 * comments, keeps up with what happens to it, and hands them to ./change-document.tsx.
 */
export function ChangePage() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { repo?: string; number?: string; pullTab?: string };
  const mountId = idFromSlug(params.repo);
  const number = pullNumber(params.number);
  if (!mountId || number === null) return <Gone />;
  // Another change starts anew: nothing of the one before stays open or half typed.
  return (
    <WithPull key={`${mountId}:${number}`} workspaceId={workspace.id} mountId={mountId} number={number}>
      {(read) => <Shown {...read} checks={params.pullTab === "checks"} />}
    </WithPull>
  );
}

const icon = <ColorIcon name={menuIcon("code")} size={16} />;

/**
 * The header of a change, and with `list="repositories"` of a repository: its name, or the room for it
 * while nobody knows it. While the side panel is hidden, the list it is in stands before it, and leads there.
 */
export function Top({ title, list = "open", actions }: { title: string | null; /** Null: it isn't in one. */ list?: ListState | "repositories" | null; actions?: React.ReactNode }) {
  const panel = useContext(SidePanelControlContext);
  const isRepo = list === "repositories";
  const back = list && panel && !panel.open ? [{ icon, label: isRepo ? "Repositories" : LIST_NAMES[list], render: <Link {...(isRepo ? at.repositories() : at.changes(list))} /> }] : [];
  const own = isRepo ? <ColorIcon name="repo" size={16} /> : back.length ? undefined : icon;
  return <PageTop actions={actions}>{title === null ? <Skeleton className="h-3.5 w-40" /> : <Crumbs items={[...back, { icon: own, label: title }]} />}</PageTop>;
}

/** A change that isn't there, or with `to` a repository: it was taken out of Files, or this person can't open it. Search has neither, so it leads to the ones that are. */
export function Gone({ to = at.changes("open"), label = "Open changes" }: { to?: Target; label?: string }) {
  // Nothing is here to talk about.
  useEmptyPage();
  return (
    <>
      <Top title="Code" list={null} />
      <MissingPage
        action={
          <Link {...to} className={buttonVariants({ size: "page" })}>
            {label}
          </Link>
        }
      />
    </>
  );
}

const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

/** Reads one pull request and keeps it up to date, for the change's page and the review page. */
export function usePull(where: PullWhere) {
  const api = usePullApi();
  const queryClient = useQueryClient();
  const page = useQuery(pullPageQuery(api, where));
  const threads = useQuery({ ...pullThreadsQuery(api, where), enabled: page.isSuccess });
  const files = useQuery({ ...pullFilesQuery(api, where, page.data?.headSha ?? ""), enabled: page.isSuccess });
  const drafts = useDraftStore(api, where, threads.data?.drafts, page.data?.headSha ?? "");
  const key = useMemo(() => pullKeys.page(where.workspaceId, where.mountId, where.number), [where]);

  useMeEvent<PullUpdatedEvent>("github.pull.updated", (event) => applyPullUpdated(queryClient, where, event, isHidden()));
  useMeEvent("github.account.updated", () => void queryClient.invalidateQueries({ queryKey: key }));

  // GitHub works out whether it can merge only when somebody asks: ask again after 3, 6 and 12 seconds.
  const unknown = page.data?.merge.state === "unknown";
  useEffect(() => {
    if (!unknown) return;
    const timers = UNKNOWN_RETRIES_MS.map((ms) => setTimeout(() => void queryClient.invalidateQueries({ queryKey: key }), ms));
    return () => timers.forEach(clearTimeout);
  }, [unknown, queryClient, key]);
  return { api, page, threads, files, drafts };
}

/** A pull request that was read, for its page and its review page to draw. */
export interface ReadPull {
  page: PullPage;
  /** The repository's name in Files. */
  repo: string;
  files: React.ComponentProps<typeof ChangeDocument>["files"];
  threads: PullThreads | undefined;
}

/** Reads a pull request for the page in it, and says so while it isn't there and when it can't be. */
export function WithPull({ workspaceId, mountId, number, children }: PullWhere & { children: (read: ReadPull) => React.ReactNode }) {
  const where = useMemo(() => ({ workspaceId, mountId, number }), [workspaceId, mountId, number]);
  const { api, page, threads, files, drafts } = usePull(where);
  const minute = useNow(60_000);
  const now = useMemo(() => new Date(minute), [minute]);
  const mount = useQuery(mountsQuery(workspaceId)).data?.find((each) => each.id === mountId);
  const queryClient = useQueryClient();

  if (page.isPending) {
    const listed = listedChange(queryClient, workspaceId, (change) => change.mountId === mountId && change.number === number);
    return (
      <>
        <Top title={listed?.title ?? null} list={listed?.state} />
        <Loading listed={listed} />
      </>
    );
  }
  if (page.isError) {
    if (isApiError(page.error) && page.error.status === 404) return <Gone />;
    return (
      <>
        <Top title={mount ? `${mount.name} #${number}` : "Code"} />
        <EmptyState
          icon={<ColorIcon name={menuIcon("code")} size={72} />}
          title="This change didn't load"
          note={errorText(page.error)}
          action={
            <span className="flex flex-wrap justify-center gap-2">
              <Button variant="outline" onClick={() => void page.refetch()}>
                Try again
              </Button>
              {mount ? (
                <a href={`https://github.com/${mount.repo}/pull/${number}`} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "outline" }))}>
                  Open on GitHub
                </a>
              ) : null}
            </span>
          }
        />
      </>
    );
  }
  return (
    <PullScope value={{ api, where, page: page.data, now }}>
      <DraftsProvider drafts={drafts}>
        {children({
          page: page.data,
          repo: mount?.name ?? page.data.repo.split("/").at(-1)!,
          files: { data: files.data, error: files.isError ? errorText(files.error, "What changed didn't load.") : null, retry: () => void files.refetch() },
          threads: threads.data,
        })}
      </DraftsProvider>
    </PullScope>
  );
}

function Shown({ page, repo, files, threads, checks }: ReadPull & { checks: boolean }) {
  const { where } = usePullScope();
  const { workspace } = useActiveWorkspace();
  const refresh = useRefresh();
  const opener = useOpenItem();
  const beside = useChatBeside();
  const detailed = useView() === "detailed";
  const returnTo = useRouterState({ select: (state) => state.location.href });
  useGithubComingBack();
  const { asked, yes } = useAskedToMerge(page, where.workspaceId);
  const acts = useChangeActs(yes);
  const [open, setOpen] = useState<ChangeOpen>(NOTHING_OPEN);
  const change = (next: Partial<ChangeOpen>) => setOpen((before) => ({ ...before, ...next }));

  const { mount, chatId, taskId, run, stop, thing, task, here, loadContext, loadFile } = useChange(page, repo);
  useRememberChange(where.workspaceId, { mountId: where.mountId, number: where.number, chatId, taskId });
  const from = page.conversation;
  const openTask = () => opener.open({ kind: "task", id: taskId!, title: from?.taskTitle ?? null });
  // Merge on the page is the answer to an agent that waits for it: the tag says so, and nothing asks twice.
  const answers = asked !== null && offersMerge(changeView(page));
  const words = page.state === "open" && run ? (answers ? besideMerge(run, asked, page.viewer.userId) : workWords(run, page.viewer.userId)) : null;
  const atWork: AtWork | null =
    run && words
      ? {
          runId: run.id,
          agent: run.agentName,
          words,
          helpers: run.agents?.going ?? 0,
          onStop: run.canStop ? stop : undefined,
          stopping: run.stopping,
          onAnswer: taskId ? openTask : () => beside.show(chatId!, { focus: true }),
        }
      : null;
  const view = changeView(page, { working: atWork?.agent ?? null });

  const reviewLink = useMemo(() => (path?: string): LinkTo => <Link {...at.pull(mount, where.number, "files")} search={((before: object) => ({ ...before, path })) as never} />, [mount, where.number]);

  const watchChat = useWatchChatBranch(chatId ?? "");
  const watchTask = useWatchTaskBranch(where.workspaceId, taskId ?? "");
  const onWatch = (on: boolean) =>
    (chatId ? watchChat : watchTask).mutate(
      { mountId: where.mountId, on },
      { onSuccess: () => refresh(["header"]), onError: (error) => toast.error(on ? "Couldn't watch it" : "Couldn't stop watching", { description: errorText(error) }) },
    );

  return (
    <ChangePointing thing={thing} here={here}>
      <Top
        title={page.title}
        list={page.state === "open" ? "open" : page.state === "merged" ? "merged" : null}
        actions={
          <ChangeMenu
            acts={acts}
            address={() => urlIn(workspace.slug, at.pull(mount, where.number))}
            onTitle={() => change({ title: true })}
            onAbout={(about) => change({ about })}
            panel={open.panel === view.main?.act || open.panel === view.second?.act ? null : open.panel}
            onPanel={(panel) => change({ panel })}
            onComments={() => change({ comments: "writing" })}
            reviewLink={reviewLink()}
            filesLink={page.state === "open" && !page.fromFork ? repoLink({ id: mount.id, name: mount.repo }, { branch: page.headBranch }) : undefined}
            from={
              taskId
                ? { label: `Open ${taskId}`, onOpen: openTask }
                : chatId && beside.chat !== chatId
                  ? { label: "Show its chat", onOpen: () => beside.show(chatId, { focus: true }) }
                  : null
            }
            watch={page.watch ? { on: page.watch.on, stopped: watchStopText(page.watch), onChange: (chatId || taskId) && page.state === "open" && page.viewer.can.fix?.allowed ? onWatch : undefined } : null}
            onTakeBack={() => beside.show(NEW_CHAT, { focus: true, text: "Take this change back." })}
          />
        }
      />
      <ChangeDocument
        view={view}
        acts={acts}
        repo={repo}
        detailed={detailed}
        open={open}
        onOpen={change}
        waiting={answers && words?.state !== "asks"}
        atWork={atWork}
        files={files}
        threads={threads}
        loadContext={loadContext}
        loadFile={loadFile}
        reviewLink={reviewLink}
        taskLink={taskId ? <Link {...at.task({ id: taskId, title: from?.taskTitle })} /> : undefined}
        onChat={chatId && beside.chat !== chatId ? () => beside.show(chatId, { focus: true }) : undefined}
        returnTo={returnTo}
        startChecks={checks}
        ask={task ? <AskTask task={task} working={atWork !== null} /> : null}
      />
    </ChangePointing>
  );
}

/** While a change is read: what its row in a list says already, and the room for the rest. */
export function Loading({ listed = null }: { listed?: CodeChange | null }) {
  const { me } = useActiveWorkspace();
  return (
    <div aria-busy aria-label="Loading the change" className="contents">
      <ChangeColumn id="loading">
        <header className="flex min-w-0 flex-col gap-1.5">
          {listed ? <PageTitle className="items-start [&>:first-child]:basis-64">{listed.title}</PageTitle> : <Skeleton className="h-8 w-80 max-w-full" />}
          {listed ? (
            <ChangeFacts repo={listed.repo} name={listed.name} by={byWords(listed.by, me.user.id)} at={listed.at} now={new Date()} />
          ) : (
            <div className="flex h-5 items-center">
              <Skeleton className="h-3.5 w-56 max-w-full" />
            </div>
          )}
        </header>
        <FileRowsLoading rows={Math.min(listed?.changes?.files || 3, 6)} />
      </ChangeColumn>
    </div>
  );
}
