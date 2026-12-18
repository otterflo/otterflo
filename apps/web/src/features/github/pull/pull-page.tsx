import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { isApiError } from "@/lib/http/errors";
import { useMeEvent } from "@/lib/live/me-events";
import type { PullPageTab } from "@/features/files/page-tabs";
import { ConnectGithubBar, useGithubAccount } from "@/features/github/accounts";
import { applyPullUpdated, errorText, pullKeys, pullPageQuery, pullThreadsQuery, UNKNOWN_RETRIES_MS, usePullApi } from "./api";
import { ChecksTab } from "./checks-tab";
import { CommitsTab } from "./commits-tab";
import { DraftsProvider, PullScope, useDraftStore, type PullWhere } from "./context";
import { ConversationTab } from "./conversation-tab";
import { FilesTab } from "./files-tab";
import { PullHeader, PullTabs } from "./header";
import { PullRail } from "./rail";
import type { PullConversation, PullUpdatedEvent } from "./types";

/*
 * A pull request's page (G3, G4; contracts/pull-request-review.md, "The page"): the header, the
 * GitHub account bar, the tabs, the tab's body and the right rail. It reads through the routes
 * `PullApiContext` gives (the API's, or a gallery's), keeps up with `github.pull.updated` (only the
 * parts named; while hidden, only marked stale), and reads again every 30 seconds while visible
 * in case the event stream is down.
 */

export interface PullPageProps extends PullWhere {
  tab: PullPageTab;
  /** `?path=`: the Files tab opens at this file. */
  path: string | null;
  /** Another tab: the page's address changes. */
  onTab: (tab: PullPageTab) => void;
  /** Where Connect GitHub comes back to: the page's own address. */
  returnTo: string;
  /** "acme/api", from the repo's mount, for "acme/api has no pull request #999.". */
  repo?: string | null;
  onOpenConversation?: (conversation: PullConversation) => void;
  /** The page's time; a gallery or a test pins it. */
  now?: Date;
}

const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

export function PullPage({ workspaceId, mountId, number, tab, path, onTab, returnTo, repo, onOpenConversation, now }: PullPageProps) {
  const api = usePullApi();
  const queryClient = useQueryClient();
  const where = useMemo(() => ({ workspaceId, mountId, number }), [workspaceId, mountId, number]);
  const page = useQuery(pullPageQuery(api, where));
  const threads = useQuery({ ...pullThreadsQuery(api, where), enabled: page.isSuccess });
  const account = useGithubAccount();
  const drafts = useDraftStore(api, where, threads.data?.drafts, page.data?.headSha ?? "");

  useMeEvent<PullUpdatedEvent>("github.pull.updated", (event) => {
    applyPullUpdated(queryClient, where, event, isHidden());
  });
  useMeEvent("github.account.updated", () => {
    void queryClient.invalidateQueries({ queryKey: pullKeys.page(workspaceId, mountId, number) });
  });

  // GitHub hasn't worked out whether it can merge: read again after 3, 6 and 12 seconds.
  const unknown = page.data?.merge.state === "unknown";
  useEffect(() => {
    if (!unknown) return;
    const timers = UNKNOWN_RETRIES_MS.map((ms) => setTimeout(() => void queryClient.invalidateQueries({ queryKey: pullKeys.page(workspaceId, mountId, number) }), ms));
    return () => timers.forEach(clearTimeout);
  }, [unknown, queryClient, workspaceId, mountId, number]);

  if (page.isPending) return <PullPageSkeleton />;
  if (page.isError) {
    const error = page.error;
    const missing = isApiError(error) && error.status === 404;
    const text = missing ? (repo ? `${repo} has no pull request #${number}.` : errorText(error, `This repo has no pull request #${number}.`)) : errorText(error, "This pull request didn't load.");
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
        <p className="max-w-md text-sm text-muted-foreground">{text}</p>
        {missing ? null : (
          <Button variant="outline" onClick={() => void page.refetch()}>
            Try again
          </Button>
        )}
      </div>
    );
  }

  return (
    <PullScope value={{ api, where, page: page.data, now }}>
      <DraftsProvider drafts={drafts}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background" data-pull={`${mountId}:${number}`}>
          <PullHeader loginFallback={account.data?.connection?.login ?? null} />
          <ConnectGithubBar returnTo={returnTo} />
          <PullTabs tab={tab} onTab={onTab} />
          <div className="flex min-h-0 flex-1">
            {tab === "files" ? (
              <FilesTab path={path} threads={threads.data} />
            ) : tab === "checks" ? (
              <ChecksTab />
            ) : tab === "commits" ? (
              <CommitsTab />
            ) : (
              <ConversationTab />
            )}
            <PullRail onOpenConversation={onOpenConversation} />
          </div>
        </div>
      </DraftsProvider>
    </PullScope>
  );
}

function PullPageSkeleton() {
  return (
    <div aria-busy className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-2 px-6 pt-5 pb-3.5">
        <Skeleton className="h-6 w-96" />
        <Skeleton className="ml-[30px] h-4 w-72" />
      </div>
      <div className="h-10 border-b border-border" />
      <div className="flex flex-1 gap-4 p-6">
        <Skeleton className="h-48 flex-1" />
        <Skeleton className="h-48 w-[248px]" />
      </div>
    </div>
  );
}
