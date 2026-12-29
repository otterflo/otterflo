import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { useDiffLayout } from "@/features/diff";
import { useSetViewed } from "@/features/github/changes/api";
import { contextLoader, fileLoader, useSeenAfter } from "@/features/github/changes/loaders";
import { GithubNote } from "@/features/github/github-note";
import { errorText } from "@/features/github/pull/api";
import { blobShaFor } from "@/features/github/pull/format";
import { useNow } from "@/features/chats/use-now";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { changeTab, parseTurn, turnParam } from "./address";
import { BranchPage, useBranch, WithBranch, type ReadBranch } from "./branch-page";
import { inReadingOrder } from "./change-view";
import { ChangePointing } from "./pointing";
import { CommitBar, ReviewPlace, SCOPES, SEGMENT, TurnBar, type ReviewSearch } from "./review-page";
import { branchCommit, useBranchReads } from "./review-reads";
import { ReviewView, type ReviewFiles, type ReviewScope } from "./review-view";

/**
 * Every line of a change that has no pull request yet: `/repos/acme-api-4f0e…/changes/ENG-12/files`,
 * `/turns` and `/commits`. The same page as a pull request's, without what is only on GitHub: comments
 * and reviews.
 */
export function BranchReview() {
  const { pullTab } = useParams({ strict: false }) as { pullTab?: string };
  const tab = changeTab(pullTab);
  if (tab === "checks" || tab === "conversation" || tab === null) return <BranchPage />;
  return <WithBranch>{(read) => <Review {...read} scope={SCOPES[tab]} />}</WithBranch>;
}

function Review({ scope, ...read }: ReadBranch & { scope: ReviewScope }) {
  const { mount, from, conversation, facts, title } = read;
  const { workspace, me } = useActiveWorkspace();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search = useSearch({ strict: false }) as ReviewSearch;
  const [layout, setLayout] = useDiffLayout();
  const minute = useNow(60_000);
  const now = useMemo(() => new Date(minute), [minute]);
  const reads = useBranchReads(conversation, mount.id, { scope, turn: parseTurn(search.turn), commit: search.commit ?? null });
  const { thing, here, link } = useBranch(read, reads.whole.data);

  const [active, setActive] = useState<string | null>(search.path ?? null);
  useEffect(() => setActive(search.path ?? null), [search.path, scope]);
  const { taskId, chatId } = from;
  const origin = useMemo(() => (taskId ? { taskId } : { chatId: chatId! }), [taskId, chatId]);
  const go = useCallback(
    (to: ReviewScope, next: ReviewSearch = {}) =>
      void navigate({ ...at.branch(link, origin, SEGMENT[to]), search: ((before: object) => ({ ...before, path: undefined, turn: undefined, commit: undefined, ...next })) as never, replace: true }),
    [navigate, link, origin],
  );

  const shown = scope === "all" ? reads.whole : scope === "turns" ? reads.ofTurn : reads.ofCommit;
  const set = shown.data;
  useSeenAfter(mount.id, set?.branch, set?.head.sha, scope === "all" && set !== undefined);
  const files = useMemo<ReviewFiles | null>(
    () =>
      set
        ? { files: inReadingOrder(set.files), moreFiles: set.moreFiles.count, ...(scope === "all" ? { viewed: set.viewer.viewed, newToYou: new Set(set.viewer.newToYou) } : {}) }
        : null,
    [set, scope],
  );
  const { query } = reads;
  const loadContext = useMemo(() => (set ? contextLoader(queryClient, workspace.id, set) : undefined), [queryClient, workspace.id, set]);
  const loadFile = useMemo(() => (set ? fileLoader(conversation, set, query) : undefined), [conversation, set, JSON.stringify(query)]); // eslint-disable-line react-hooks/exhaustive-deps

  const { mutate } = useSetViewed(conversation, mount.id);
  const whole = reads.whole.data;
  const onToggleViewed = useCallback(
    (path: string, viewed: boolean) => {
      const file = whole?.files.find((each) => each.path === path);
      if (!whole || !file) return;
      mutate({ branch: whole.branch, path, viewed, blobSha: blobShaFor(file) }, { onError: (error) => toast.error("Couldn't mark it viewed", { description: errorText(error) }) });
    },
    [mutate, whole],
  );

  return (
    <ChangePointing thing={thing} here={here}>
      <ReviewPlace title={title} back={<Link {...at.branch(link, origin)} />}>
        <ReviewView
          scope={scope}
          onScope={(next) => go(next)}
          withTurns
          layout={layout}
          onLayout={setLayout}
          files={{ data: files, error: shown.isError ? errorText(shown.error, "What changed didn't load.") : null, retry: () => void shown.refetch() }}
          active={active}
          onActive={setActive}
          turns={{ data: reads.turns.data?.turns ?? null, error: reads.turns.isError ? errorText(reads.turns.error) : null, retry: () => void reads.turns.refetch() }}
          turn={reads.turn}
          onTurn={(turn) => go("turns", { turn: turnParam(turn) })}
          commits={{
            data: reads.commits.data ? { list: reads.commits.data.commits.map(branchCommit), total: reads.commits.data.total } : null,
            error: reads.commits.isError ? errorText(reads.commits.error) : null,
            retry: () => void reads.commits.refetch(),
          }}
          commit={reads.commit}
          onCommit={(commit) => go("commits", { commit })}
          viewerId={me.user.id}
          now={now}
          onToggleViewed={scope === "all" ? onToggleViewed : undefined}
          loadContext={loadContext}
          loadFile={loadFile}
          emptyText={scope === "turns" ? "This turn changed nothing here" : scope === "commits" ? "This commit changed no files" : undefined}
          bar={
            scope === "turns" && set?.turn ? (
              <TurnBar info={set.turn} set={set} viewerId={me.user.id} />
            ) : scope === "commits" && set ? (
              <CommitBar commit={set.commit} repo={mount.repo} pushed={set.pushed} />
            ) : set && !set.pushed && facts.pushedAt ? (
              <GithubNote message="Some of this isn't on GitHub yet." className="px-6 pt-3" />
            ) : null
          }
        />
      </ReviewPlace>
    </ChangePointing>
  );
}
