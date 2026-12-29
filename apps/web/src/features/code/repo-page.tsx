import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { usePageAbout } from "@/features/chats/beside/about";
import { TryAgain } from "@/features/files/home/home-section";
import { mountsQuery } from "@/features/github/api";
import { RepoContent } from "@/features/github/repo-content";
import { RepoMenu } from "@/features/github/repo-menu";
import { useRepoInCode } from "@/features/github/repo-place";
import type { RepoMount } from "@/features/github/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug } from "@/lib/links";
import { Gone, Loading, Top } from "./change-page";
import { useTeamRoot } from "./repos";
import { useLiveChanges } from "./use-changes";

/** A repository in Code, at `/repos/acme-app-4f0e…`: its code, its pull requests and its branches. */
export function RepoPage() {
  const { workspace } = useActiveWorkspace();
  const mountId = idFromSlug((useParams({ strict: false }) as { repo?: string }).repo);
  const mounts = useQuery(mountsQuery(workspace.id));
  const mount = mounts.data?.find(({ id }) => id === mountId) ?? null;
  useLiveChanges(workspace.id);
  if (mount) return <Shown key={mount.id} mount={mount} />;
  if (mounts.isPending && mountId) {
    return (
      <>
        <Top title={null} list="repositories" />
        <Loading />
      </>
    );
  }
  if (!mounts.isError) return <Gone to={at.repositories()} label="Repositories" />;
  return (
    <>
      <Top title="Code" list={null} />
      <div className="p-9">
        <TryAgain onRetry={() => void mounts.refetch()}>Can't load the repository.</TryAgain>
      </div>
    </>
  );
}

function Shown({ mount }: { mount: RepoMount }) {
  const place = useRepoInCode(mount);
  usePageAbout({ kind: "repo", id: mount.id, label: mount.name, placeholder: "What should change?" }, useTeamRoot(mount));
  return (
    <>
      <Top title={mount.name} list="repositories" actions={<RepoMenu mount={mount} spot={place} />} />
      <RepoContent mount={mount} place={place} />
    </>
  );
}
