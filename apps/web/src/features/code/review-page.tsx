import { useCallback, useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useRouterState, useSearch } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import { Comment01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useDiffLayout, type DiffFile } from "@/features/diff";
import { ConnectGithubBar } from "@/features/github/accounts";
import { ExternalMark } from "@/features/github/github-bits";
import { contextLoader, fileLoader, useSeenAfter } from "@/features/github/changes/loaders";
import type { ChangeSet, TurnInfo } from "@/features/github/changes/types";
import { UndoStateLine, UndoTurnButton } from "@/features/github/changes/undo";
import { GithubNote } from "@/features/github/github-note";
import { errorText, pullCommitQuery, pullCommitsQuery } from "@/features/github/pull/api";
import { useDrafts, usePullScope } from "@/features/github/pull/context";
import { shortSha } from "@/features/github/pull/format";
import type { PullPage } from "@/features/github/pull/types";
import { menuIcon } from "@/features/icons/drawings";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug } from "@/lib/links";
import { PageTop } from "@/shell/page-top";
import { changeTab, parseTurn, pullNumber, turnParam } from "./address";
import { Panel } from "./change-buttons";
import { ChangePage, Gone, WithPull, type ReadPull } from "./change-page";
import { inReadingOrder } from "./change-view";
import { ChangePointing } from "./pointing";
import { branchCommit, conversationOf, movedOn, pullCommit, useBranchReads, useViewedOnPull } from "./review-reads";
import { ReviewView, type ReviewFiles, type ReviewScope } from "./review-view";
import { useAnnotations } from "./threads";
import { useChange } from "./use-change";

/** Which of the review page's addresses shows what. */
export const SCOPES = { files: "all", turns: "turns", commits: "commits" } as const;
export const SEGMENT: Record<ReviewScope, "files" | "turns" | "commits"> = { all: "files", turns: "turns", commits: "commits" };

/** What the review page is at, as its address says it: `?path=`, `?turn=`, `?commit=`. */
export interface ReviewSearch {
  path?: string;
  turn?: string;
  commit?: string;
}

/**
 * Every line of a change, to read it through: `/repos/acme-app-4f0e…/pulls/214/files`, `/turns` and
 * `/commits`. `/checks` is the change's own page with its checks open: that is where they are.
 */
export function ReviewPage() {
  const { workspace } = useActiveWorkspace();
  const { repo, number, pullTab } = useParams({ strict: false }) as { repo?: string; number?: string; pullTab?: string };
  const mountId = idFromSlug(repo);
  const pull = pullNumber(number);
  const tab = changeTab(pullTab);
  if (!mountId || pull === null) return <Gone />;
  if (tab === "checks" || tab === "conversation" || tab === null) return <ChangePage />;
  return (
    <WithPull key={`${mountId}:${pull}`} workspaceId={workspace.id} mountId={mountId} number={pull}>
      {(read) => <OnePull {...read} scope={SCOPES[tab]} />}
    </WithPull>
  );
}

function OnePull({ page, repo, ...read }: ReadPull & { scope: ReviewScope }) {
  const change = useChange(page, repo);
  return (
    <ChangePointing thing={change.thing} here={change.here}>
      <PullReview page={page} repo={repo} change={change} {...read} />
    </ChangePointing>
  );
}

function PullReview({ page, files, threads, scope, change }: ReadPull & { scope: ReviewScope; change: ReturnType<typeof useChange> }) {
  const { api, where, now = new Date() } = usePullScope();
  const { me } = useActiveWorkspace();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search = useSearch({ strict: false }) as ReviewSearch;
  const returnTo = useRouterState({ select: (state) => state.location.href });
  const drafts = useDrafts();
  const annotations = useAnnotations(threads);
  const [layout, setLayout] = useDiffLayout();
  const { mount } = change;

  const conversation = useMemo(() => conversationOf(page.conversation, where.workspaceId), [page.conversation, where.workspaceId]);
  const reads = useBranchReads(conversation, where.mountId, { scope, turn: parseTurn(search.turn), commit: search.commit ?? null });
  // Somebody who can't open the conversation still sees the commits, as GitHub has them.
  const onGithub = useQuery({ ...pullCommitsQuery(api, where), enabled: scope === "commits" && !conversation });
  const sha = search.commit ?? onGithub.data?.commits.at(-1)?.sha ?? null;
  const ofCommit = useQuery({ ...pullCommitQuery(api, where, sha ?? ""), enabled: scope === "commits" && !conversation && sha !== null });

  const [active, setActive] = useState<string | null>(search.path ?? null);
  useEffect(() => setActive(search.path ?? null), [search.path, scope]);

  // One place in the address: Back leads out of the page, not through everything that was looked at in it.
  const go = useCallback(
    (to: ReviewScope, next: ReviewSearch = {}) =>
      void navigate({ ...at.pull(mount, where.number, SEGMENT[to]), search: ((before: object) => ({ ...before, path: undefined, turn: undefined, commit: undefined, ...next })) as never, replace: true }),
    [navigate, mount, where.number],
  );

  const viewed = useViewedOnPull();
  const { mutate, blobOf } = viewed;
  const onToggleViewed = useCallback((path: string, on: boolean) => mutate({ path, viewed: on, blobSha: blobOf(path) }, { onError: (error) => toast.error("Couldn't mark it viewed", { description: errorText(error) }) }), [mutate]); // eslint-disable-line react-hooks/exhaustive-deps

  const set: ChangeSet | null = scope === "turns" ? (reads.ofTurn.data ?? null) : scope === "commits" ? (reads.ofCommit.data ?? null) : null;
  useSeenAfter(where.mountId, page.headBranch, page.headSha, conversation !== null && scope === "all" && files.data !== undefined);

  const fresh = reads.whole.data?.viewer.newToYou;
  const shown = useMemo<ReviewFiles | null>(() => {
    if (scope === "all") return files.data ? { files: inReadingOrder(files.data.files), moreFiles: files.data.moreFiles?.count ?? 0, viewed: files.data.viewed, newToYou: new Set(fresh) } : null;
    const from = conversation ? set : ofCommit.data;
    return from ? { files: inReadingOrder(from.files), moreFiles: from.moreFiles?.count ?? 0 } : null;
  }, [scope, files.data, fresh, conversation, set, ofCommit.data]);
  const read = scope === "all" ? files : scope === "turns" ? reads.ofTurn : conversation ? reads.ofCommit : ofCommit;
  const failed = "refetch" in read ? (read.isError ? errorText(read.error, "What changed didn't load.") : null) : read.error;
  // A commit that isn't on GitHub yet has no lines here before it is.
  const retry = "refetch" in read ? (isApiError(read.error) && read.error.status === 409 ? null : () => void read.refetch()) : read.retry;

  const ofBranch = useMemo(() => (set ? contextLoader(queryClient, where.workspaceId, set) : undefined), [queryClient, where.workspaceId, set]);
  const { query } = reads;
  const wholeFile = useMemo(() => (set && conversation ? fileLoader(conversation, set, query) : undefined), [set, conversation, JSON.stringify(query)]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = page.state === "open";
  const mayComment = open && Boolean(page.viewer.can.line_comment?.allowed);
  // Lines are commented on as the whole change has them, so in a turn or a commit the way there is one click.
  const fileActions = useMemo(
    () =>
      scope !== "all" && mayComment
        ? (file: DiffFile) => (
            <Button variant="ghost" size="icon-sm" aria-label={`Comment on ${file.path}`} title="Comment on it in All changes" onClick={() => go("all", { path: file.path })}>
              <HugeiconsIcon icon={Comment01Icon} strokeWidth={1.75} aria-hidden />
            </Button>
          )
        : undefined,
    [scope, mayComment, go],
  );

  const commits = conversation ? reads.commits : onGithub;
  return (
    <ReviewPlace
      title={page.title}
      back={<Link {...at.pull(mount, where.number)} search={((before: object) => ({ ...before, path: undefined, turn: undefined, commit: undefined })) as never} />}
      actions={open ? <ReviewButton page={page} /> : null}
    >
      <ReviewView
        scope={scope}
        onScope={(next) => go(next)}
        withTurns={conversation !== null}
        layout={layout}
        onLayout={setLayout}
        files={{ data: shown, error: failed, retry }}
        active={active}
        onActive={setActive}
        turns={{ data: reads.turns.data?.turns ?? null, error: reads.turns.isError ? errorText(reads.turns.error) : null, retry: () => void reads.turns.refetch() }}
        turn={reads.turn}
        onTurn={(turn) => go("turns", { turn: turnParam(turn) })}
        commits={{
          data: conversation
            ? reads.commits.data
              ? { list: reads.commits.data.commits.map(branchCommit), total: reads.commits.data.total }
              : null
            : onGithub.data
              ? { list: onGithub.data.commits.map(pullCommit).reverse(), total: onGithub.data.total }
              : null,
          error: commits.isError ? errorText(commits.error) : null,
          retry: () => void commits.refetch(),
        }}
        commit={conversation ? reads.commit : sha}
        onCommit={(commit) => go("commits", { commit })}
        viewerId={me.user.id}
        now={now}
        annotations={scope === "all" ? annotations : undefined}
        onToggleViewed={scope === "all" ? onToggleViewed : undefined}
        onAddComment={scope === "all" && mayComment ? drafts.start : undefined}
        fileActions={fileActions}
        loadContext={scope === "all" ? change.loadContext : ofBranch}
        loadFile={scope === "all" ? change.loadFile : wholeFile}
        emptyText={scope === "turns" ? "This turn changed nothing here" : scope === "commits" ? "This commit changed no files" : undefined}
        bar={
          scope === "turns" && set?.turn ? (
            <TurnBar info={set.turn} set={set} viewerId={me.user.id} />
          ) : scope === "commits" && shown ? (
            <CommitBar commit={set?.commit ?? ofCommit.data?.commit ?? null} repo={page.repo} pushed={set?.pushed ?? true} />
          ) : scope === "all" ? (
            <>
              {/* This is where somebody comments and reviews, so it says here who they would do it as. */}
              {open ? <ConnectGithubBar returnTo={returnTo} className="px-6 pt-2" /> : null}
              {movedOn(reads.whole.data, files.data) ? (
                <GithubNote message="More was changed since, and isn't on GitHub yet." className="px-6 pt-3">
                  <Button variant="ghost" size="sm" onClick={() => go("turns")}>
                    Show it by turn
                  </Button>
                </GithubNote>
              ) : null}
            </>
          ) : null
        }
      />
    </ReviewPlace>
  );
}

/** Your review, which the comments you wrote on lines go out with. */
function ReviewButton({ page }: { page: PullPage }) {
  const drafts = useDrafts();
  const [open, setOpen] = useState(false);
  if (!page.viewer.can.review_comment?.allowed && !page.viewer.can.approve?.allowed && !page.viewer.can.request_changes?.allowed) return null;
  return (
    <Panel kind="review" open={open} onOpen={setOpen}>
      <PopoverTrigger render={<Button shortcut="mod+enter" />}>{drafts.count > 0 ? `Review · ${drafts.count}` : "Review"}</PopoverTrigger>
    </Panel>
  );
}

/** The page around the code: where it belongs, and its one button. */
export function ReviewPlace({ title, back, actions, children }: { title: string; back: ReactElement; actions?: ReactNode; children: ReactNode }) {
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageTop actions={actions}>
        <Crumbs items={[{ icon: <ColorIcon name={menuIcon("code")} size={16} />, label: title, render: back }, { label: "Review the code" }]} />
      </PageTop>
      {children}
    </ShortcutScope>
  );
}

const BAR = "flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-6 pt-2.5 text-sm";

/** Above a turn's code: what was asked, and "Undo this turn", which says why when somebody else has to do it. */
export function TurnBar({ info, set, viewerId }: { info: TurnInfo; set: ChangeSet; viewerId: string }) {
  const target = { runId: info.runId, turn: info.turn, mountId: set.mountId, repo: set.repo, branch: set.branch, files: set.stats.files };
  return (
    <div className={BAR}>
      <span dir="auto" className="min-w-0 flex-1 basis-40 truncate text-foreground" title={info.title || undefined}>
        {info.title || "A turn"}
      </span>
      {set.pushed ? null : <span className="shrink-0 text-xs text-muted-foreground">Not on GitHub yet</span>}
      {info.undo ? <UndoStateLine undo={info.undo} target={target} canAct={info.person.userId === viewerId} /> : <UndoTurnButton target={target} ability={info.canUndo} />}
    </div>
  );
}

/** Above a commit's code: its first line, and the commit on GitHub. */
export function CommitBar({ commit, repo, pushed }: { commit: { sha: string; subject: string } | null; repo: string; pushed: boolean }) {
  if (!commit) return null;
  return (
    <div className={BAR}>
      <span dir="auto" className="min-w-0 flex-1 basis-40 truncate text-foreground" title={commit.subject}>
        {commit.subject}
      </span>
      {pushed ? (
        <a href={`https://github.com/${repo}/commit/${commit.sha}`} target="_blank" rel="noopener noreferrer" title="Open on GitHub" className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
          {shortSha(commit.sha)}
          <ExternalMark />
        </a>
      ) : (
        <span className="shrink-0 text-xs text-muted-foreground">{shortSha(commit.sha)} · not on GitHub yet</span>
      )}
    </div>
  );
}
