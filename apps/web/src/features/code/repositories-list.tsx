import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ListRow } from "@otterflo/ui/components/list-row";
import { Tag } from "@otterflo/ui/components/tag";
import { Add01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { RowSkeletons, TryAgain } from "@/features/files/home/home-section";
import { placeMark } from "@/features/files/home/place-mark";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { canManageWorkspace } from "@/features/settings/permissions";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { openIn } from "./list";
import { ListPage } from "./list-page";
import { NoCodePage } from "./no-code";
import { isConnected, useRepos } from "./repos";
import { inPanelOrder } from "./start";
import { useChanges, useLiveChanges } from "./use-changes";

/** Every repository in Files that somebody can open, with what it is, how much is open in it and its folder. */
export function RepositoriesPage() {
  const { workspace } = useActiveWorkspace();
  const { repos, loaded, failed, retry, nothing } = useRepos(workspace.id);
  const { counts } = useChanges(workspace.id, "open");
  useLiveChanges(workspace.id);
  const { byRoot } = useTeamsByRoot();
  const teams = [...byRoot.values()];
  if (nothing) return <NoCodePage why={nothing} />;
  return (
    <ListPage
      name="Repositories"
      actions={
        canManageWorkspace(workspace.role) ? (
          <Link {...at.githubPlugin()} className={cn(buttonVariants({ variant: "outline" }))}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
            Add a repository
          </Link>
        ) : null
      }
    >
      {failed ? (
        <TryAgain onRetry={retry}>Can't load the repositories.</TryAgain>
      ) : !loaded ? (
        <RowSkeletons count={3} />
      ) : (
        <ul aria-label="Repositories">
          {inPanelOrder(repos, teams).map((repo) => {
            const team = teams.find(({ id }) => id === repo.teamId);
            const open = openIn(counts, [repo.id]);
            return (
              <li key={repo.id}>
                <ListRow
                  title={repo.name}
                  picture={<ColorIcon name="repo" size={24} className={isConnected(repo) ? undefined : "opacity-60"} />}
                  note={[repo.summary || repo.description || repo.repo]}
                  tags={
                    isConnected(repo) ? (
                      open ? (
                        <span className="text-xs text-muted-foreground tabular-nums">{open} open</span>
                      ) : null
                    ) : (
                      <Tag tone="gray">Not connected</Tag>
                    )
                  }
                  place={placeMark(team ? { kind: "team", team } : null)}
                  render={<Link {...at.repo({ id: repo.id, repo: repo.name })} />}
                />
              </li>
            );
          })}
        </ul>
      )}
    </ListPage>
  );
}
