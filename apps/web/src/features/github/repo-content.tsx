import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DetailLine, PageTitle } from "@otterflo/ui/components/page-title";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Spinner } from "@otterflo/ui/components/spinner";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import { PageColumn } from "@/features/code/list-page";
import { isConnected } from "@/features/code/repos";
import { SeePlugins } from "@/features/code/see-plugins";
import { RowSkeletons, TryAgain } from "@/features/files/home/home-section";
import { placeMark } from "@/features/files/home/place-mark";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { isNotBuilt, pullsQuery, treeQuery } from "./api";
import { commitDate, disconnectedText } from "./format";
import { GithubNote } from "./github-note";
import { DEFAULT_PULL_FILTERS, pullListQuery } from "./pull-list/api";
import { countText, lineOfOpen } from "./pull-list/format";
import { PullListTab, PullRows } from "./pull-list/pull-list-tab";
import { RepoBranches } from "./repo-branches";
import { RepoCode } from "./repo-code";
import { mainOf } from "./repo-address";
import type { RepoPlace } from "./repo-place";
import { repoTabs, type RepoTab } from "./repo-tabs";
import type { RepoMount } from "./types";

/** A repository somebody added in the last ten minutes: its files may still be on their way. */
export function isNewMount(mount: Pick<RepoMount, "createdAt">, now: Date = new Date()): boolean {
  return Boolean(mount.createdAt) && now.getTime() - new Date(mount.createdAt!).getTime() < 10 * 60_000;
}

const PART: Record<RepoTab, string> = { code: "Code", pulls: "Pull requests", issues: "Issues", branches: "Branches" };

/**
 * A repository: what it is, then its code at a branch, its pull requests or its branches. The same in Code,
 * where it is a page, and in Files, where it is its folder's.
 */
export function RepoContent({ mount, place }: { mount: RepoMount; place: RepoPlace }) {
  const { workspace } = useActiveWorkspace();
  const beside = useChatBeside();
  const connected = isConnected(mount);
  const { byRoot } = useTeamsByRoot();
  const team = [...byRoot.values()].find(({ id }) => id === mount.teamId);
  const folder = placeMark(team ? { kind: "team", team } : null);
  const isNew = isNewMount(mount);
  const top = useQuery({ ...treeQuery(workspace.id, mount.id, mainOf(mount), ""), enabled: connected });
  // The list as it is at first: how many there are, read as the page opens, so that part opens at once.
  const pulls = useQuery({ ...pullListQuery(workspace.id, mount.id, DEFAULT_PULL_FILTERS), enabled: connected });
  // A server from before that list has the open ones.
  const older = isNotBuilt(pulls.error);
  const openPulls = useQuery({ ...pullsQuery(workspace.id, mount.id), enabled: older });
  const openCount = pulls.data?.counts.open ?? (older ? openPulls.data?.length : undefined) ?? mount.openPullRequests;
  return (
    <PageColumn>
      <header className="flex flex-col gap-2">
        <PageTitle
          icon={<ColorIcon name="repo" size={28} />}
          actions={
            connected ? (
              <Button variant="outline" size="page" onClick={() => beside.show(NEW_CHAT, { focus: true })}>
                New change
              </Button>
            ) : null
          }
        >
          {mount.name}
        </PageTitle>
        <DetailLine>
          <a href={`https://github.com/${mount.repo}`} target="_blank" rel="noopener noreferrer" title="Open on GitHub">
            {mount.repo}
          </a>
          {team ? (
            <span className="flex items-center gap-1.5">
              {folder.icon}
              {folder.name}
            </span>
          ) : null}
          {isNew && mount.createdBy ? (
            <span>
              {mount.createdBy.name} added it to Files {commitDate(mount.createdAt).toLowerCase()}
            </span>
          ) : null}
        </DetailLine>
        {mount.summary || mount.description ? (
          <p dir="auto" className="max-w-[70ch] text-sm wrap-anywhere text-foreground">
            {mount.summary || mount.description}
          </p>
        ) : null}
      </header>
      {!connected ? (
        <GithubNote message={disconnectedText(mount)}>
          <SeePlugins />
        </GithubNote>
      ) : isNew && top.isPending ? (
        <GettingFiles branch={mainOf(mount)} team={team?.name} />
      ) : (
        <>
          <Segmented
            label="Part of the repository"
            className="max-w-full"
            value={place.tab}
            onChange={(tab) => place.go({ tab })}
            items={repoTabs().map((tab) => ({ value: tab, label: tab === "pulls" && openCount != null ? `${PART[tab]} ${countText(openCount)}` : PART[tab] }))}
          />
          {place.tab === "pulls" ? (
            !older ? (
              <PullListTab mount={mount} filters={place.pulls} onFilters={(filters) => place.go({ pulls: filters })} />
            ) : openPulls.data ? (
              openPulls.data.length > 0 ? (
                <PullRows mount={mount} lines={openPulls.data.map(lineOfOpen)} />
              ) : (
                <p className="text-sm text-muted-foreground">No open pull requests in {mount.repo}.</p>
              )
            ) : openPulls.isPending ? (
              <RowSkeletons count={4} />
            ) : (
              <TryAgain onRetry={() => void openPulls.refetch()}>{failureText(openPulls.error, "The pull requests didn't load.")}</TryAgain>
            )
          ) : place.tab === "branches" ? (
            <RepoBranches mount={mount} place={place} />
          ) : (
            // Issues get their part here once they ship (./repo-tabs.ts). Until then their address shows the code.
            <RepoCode mount={mount} place={place} />
          )}
        </>
      )}
    </PageColumn>
  );
}

/** Right after somebody added it: its files are on their way, with what is done already. */
function GettingFiles({ branch, team }: { branch: string; team: string | undefined }) {
  const steps: Array<{ label: string; state: "done" | "now" | "next" }> = [
    { label: "Folder made", state: "done" },
    { label: `Access set from ${team ?? "the team folder"}`, state: "done" },
    { label: `Files on ${branch}`, state: "now" },
    { label: "Added to what agents read", state: "next" },
  ];
  return (
    <section aria-label="Getting the files from GitHub" className="flex flex-col gap-3 rounded-xl border border-line-raised bg-card px-5 py-4">
      <div className="flex items-center gap-2.5">
        <Spinner variant="current" className="size-4 text-muted-foreground" />
        <h2 className="flex-1 text-sm font-medium text-foreground">Getting the files from GitHub</h2>
      </div>
      <ol className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
        {steps.map(({ label, state }) => (
          <li key={label} aria-current={state === "now" ? "step" : undefined} className={cn("flex items-center gap-1.5 whitespace-nowrap", state === "next" ? "text-muted-foreground" : "text-foreground")}>
            {state === "done" ? (
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />
            ) : state === "now" ? (
              <span aria-hidden className="flex size-3.5 items-center justify-center rounded-full border border-current">
                <span className="size-1.5 rounded-full bg-current" />
              </span>
            ) : (
              <span aria-hidden className="size-3.5 rounded-full border border-dashed border-current" />
            )}
            {label}
          </li>
        ))}
      </ol>
    </section>
  );
}
