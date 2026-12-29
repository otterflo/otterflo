import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { ListRow } from "@otterflo/ui/components/list-row";
import { ThingHead } from "@otterflo/ui/components/page-body";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { SoftPanel } from "@otterflo/ui/components/soft-panel";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { Add01Icon, Cancel01Icon, HugeiconsIcon, Tick02Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { cloudLinkQuery } from "@/features/cloud/api";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { Notice } from "@/features/plugins/discover/page-bits";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadingRows } from "@/features/tools/loading-rows";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import { AddToFilesDialog } from "./add-to-files-dialog";
import { githubStatusQuery, isUnavailable, mountsQuery, repositoriesQuery, useInstallGithub } from "./api";
import { pathParts, updatedAgo } from "./format";
import { ExternalMark, RepoFolderIcon } from "./github-bits";
import { openRepoFolderWhenThere } from "./repo-folders";
import type { GithubInstallation, GithubRepository, GithubStatus, RepoMount } from "./types";

/** GitHub's page for the installation: where people share more repos or uninstall. */
export function installationUrl(installation: GithubInstallation): string {
  return installation.account.type === "Organization"
    ? `https://github.com/organizations/${encodeURIComponent(installation.account.login)}/settings/installations/${encodeURIComponent(installation.id)}`
    : `https://github.com/settings/installations/${encodeURIComponent(installation.id)}`;
}

/**
 * GitHub's own part of its page under Plugins: installing the app, then every repo it can see, with where it
 * is in Files. An account that another workspace has comes back from GitHub as a notice over it.
 */
export function GithubSection() {
  const { workspace } = useActiveWorkspace();
  const status = useQuery(githubStatusQuery(workspace.id));
  const [inUse, setInUse] = useState<{ login: string | null } | null>(null);
  useInstallResult({ onInUse: setInUse });
  const manage = canManageWorkspace(workspace.role);
  if (status.isPending) return <LoadingRows label="Loading GitHub" />;
  if (status.isError && !isUnavailable(status.error)) {
    return (
      <Notice
        broken
        action={
          <Button variant="outline" onClick={() => void status.refetch()}>
            Try again
          </Button>
        }
      >
        GitHub didn’t load. {failureText(status.error, "Try again in a moment.")}
      </Notice>
    );
  }
  return (
    <div className="flex min-w-0 flex-col">
      <GithubCard status={status.data ?? null} manage={manage} workspaceName={workspace.name} workspaceId={workspace.id} />
      {inUse && !status.data?.installation ? <InstallationInUse login={inUse.login} workspaceId={workspace.id} manage={manage} onTryAgain={() => setInUse(null)} /> : null}
    </div>
  );
}

/** What GitHub's install page came back with (`?github=connected`, `?github=error&reason=…`). */
export type InstallResult = { kind: "connected" } | { kind: "in_use"; login: string | null } | { kind: "error"; reason: string | null };

/**
 * Reads the return. An account another Otterflo workspace has comes as
 * `code=installation_in_use&account=<login>` (no `account` when the cloud didn't say which);
 * every other failure as its sentence in `reason`.
 */
export function installResult(search: Record<string, unknown>): InstallResult | null {
  const result = typeof search.github === "string" ? search.github : null;
  if (!result) return null;
  if (result === "connected") return { kind: "connected" };
  if (search.code === "installation_in_use") return { kind: "in_use", login: typeof search.account === "string" && search.account ? search.account : null };
  return { kind: "error", reason: typeof search.reason === "string" ? search.reason : null };
}

/**
 * `?github=connected` or `?github=error&reason=…`, from GitHub's install page: said once. An account that
 * another workspace has is a notice on GitHub's page (`onInUse`); anywhere else this opens that page with it.
 */
export function useInstallResult({ onInUse }: { onInUse?: (inUse: { login: string | null }) => void } = {}) {
  const navigate = useNavigate();
  const search = useRouterState({ select: (router) => router.location.search as Record<string, unknown> });
  const result = installResult(search ?? {});
  const key = result ? JSON.stringify(result) : null;
  useEffect(() => {
    if (!result) return;
    if (result.kind === "in_use") {
      if (onInUse) {
        onInUse({ login: result.login });
        void navigate({ to: ".", search: {}, replace: true });
      } else {
        void navigate({ ...at.githubPlugin(), search: { github: "error", code: "installation_in_use", ...(result.login ? { account: result.login } : {}) }, replace: true });
      }
      return;
    }
    if (result.kind === "connected") toast.success("GitHub is connected", { description: "Add a repo to Files to put agents to work on it." });
    else toast.error("GitHub didn’t connect", { description: result.reason ?? "Try installing the app again." });
    void navigate({ to: ".", search: {}, replace: true });
    // Once per answer: `key` names it.
  }, [key, navigate]);
}

/** Back from GitHub with an account that another Otterflo workspace has. "Try again" installs again. */
export function InstallationInUse({ login, workspaceId, manage, onTryAgain }: { login: string | null; workspaceId: string; manage: boolean; onTryAgain: () => void }) {
  const install = useInstall(workspaceId);
  return (
    <div role="alert">
      <Notice
        broken
        action={
          manage ? (
            <Button
              variant="outline"
              loading={install.isPending}
              onClick={() => {
                onTryAgain();
                install.start();
              }}
            >
              Try again
            </Button>
          ) : null
        }
      >
        <span className="font-medium">{login ?? "This GitHub account"} is linked to another Otterflo workspace.</span>{" "}
        <span className="text-muted-foreground">One GitHub account works with one workspace. Remove it there first, then install again.</span>
      </Notice>
    </div>
  );
}

function useInstall(workspaceId: string) {
  const install = useInstallGithub(workspaceId);
  return {
    isPending: install.isPending,
    start: () => install.mutate(undefined, { onError: (error) => toast.error("GitHub didn’t open", { description: failureText(error, "Try again in a moment.") }) }),
  };
}

export function GithubCard({
  status,
  manage,
  workspaceName,
  workspaceId,
}: {
  /** Null when GitHub isn't set up on this server. */
  status: GithubStatus | null;
  /** Owners and admins install, add repos and disconnect. */
  manage: boolean;
  workspaceName: string;
  workspaceId: string;
}) {
  const installation = status?.configured ? status.installation : null;
  if (!status?.configured) return <NotSetUp />;
  if (!installation) return <InstallApp cloud={status.provider === "cloud"} manage={manage} workspaceName={workspaceName} workspaceId={workspaceId} />;
  return <Repos workspaceId={workspaceId} manage={manage} manageUrl={installationUrl(installation)} />;
}

const githubTile = <ProviderTile provider="github" name="GitHub" size={56} />;

// The push rule (contracts/github.md, "The push rule"): pushes to its own branch go without asking, people
// review at the pull request, and rewriting a branch asks first.
const CAN = ["Read code and check results", "Push to its own otterflo/… branches", "Open pull requests and comment"];
const NEVER = ["Rewrites a branch without asking", "Merges without your OK, or pushes to main", "Sees repos you didn’t pick"];

/** Before the app is installed: what it can do and what it never does, the three steps, and the one button. */
function InstallApp({ cloud, manage, workspaceName, workspaceId }: { cloud: boolean; manage: boolean; workspaceName: string; workspaceId: string }) {
  const { me } = useActiveWorkspace();
  const install = useInstall(workspaceId);
  const line = !manage
    ? `An owner or admin can install it, to put ${workspaceName}’s repos in Files.`
    : cloud
      ? `Put ${workspaceName}’s repos in Files with Otterflo’s GitHub App. Otterflo Cloud asks you to confirm, then GitHub opens.`
      : `Put ${workspaceName}’s repos in Files. Agents work on them in branches and pull requests.`;
  const steps = [cloud ? "Install Otterflo’s app" : "Install the app", "Pick repos to share", "Put each one in a folder"];
  return (
    <>
      <ThingHead
        picture={githubTile}
        name="GitHub"
        action={
          manage ? (
            <Button size="page" loading={install.isPending} onClick={install.start}>
              Install on GitHub
              <ExternalMark />
            </Button>
          ) : null
        }
      >
        <span>Not connected</span>
        {cloud ? <span>Through Otterflo Cloud</span> : null}
      </ThingHead>
      <p className="mt-5 text-sm text-foreground">{line}</p>
      <SoftPanel className="mt-5 px-5 py-4">
        <ol aria-label="How to connect it" className="flex flex-wrap gap-x-6 gap-y-2.5">
          {steps.map((step, index) => (
            <li key={step} className="flex items-center gap-2.5">
              <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-chip text-xs font-medium tabular-nums">
                {index + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
      </SoftPanel>
      <div className="mt-6 flex flex-wrap gap-x-8 gap-y-6">
        <PromiseList title="The app can" items={CAN} icon={Tick02Icon} tone="text-success" />
        <PromiseList title="It never" items={NEVER} icon={Cancel01Icon} tone="text-muted-foreground" />
      </div>
      {cloud ? (
        <p className="mt-6 text-xs text-muted-foreground">
          On GitHub, pushes and pull requests show as <span className="font-medium text-foreground">otterflo[bot]</span>. Commits stay “Agent for {me?.user?.name || "you"}”.
        </p>
      ) : null}
    </>
  );
}

function PromiseList({ title, items, icon, tone }: { title: string; items: string[]; icon: IconSvgElement; tone: string }) {
  return (
    <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-2">
      <h2 className="text-sm text-muted-foreground">{title}</h2>
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2.5 text-sm text-foreground">
            <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden className={cn("mt-[3px] size-3.5 shrink-0", tone)} />
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A GitHub App of the server's own (`GITHUB_PROVIDER=direct`): how to register it and the API's
 * settings for it (`GITHUB_APP_ID`, its key, webhook secret and OAuth client), in
 * docs/self-hosting/github.md.
 */
export const OWN_GITHUB_APP_DOCS_URL = "https://github.com/otterflo/otterflo/blob/main/docs/self-hosting/github.md";

/**
 * No GitHub App on this server, and GitHub through Otterflo Cloud isn't on. A server's admins can link the
 * server first, or register a GitHub App of their own.
 */
function NotSetUp() {
  const link = useQuery(cloudLinkQuery());
  const canLink = link.data?.canManage === true && link.data.mode === "self_hosted";
  const linked = link.data?.status === "linked";
  return (
    <>
      <ThingHead picture={githubTile} name="GitHub">
        <span>GitHub isn’t set up on this server</span>
      </ThingHead>
      <p className="mt-5 text-sm text-foreground">Use Otterflo’s app through Otterflo Cloud, or register a GitHub App of your own.</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <a href={OWN_GITHUB_APP_DOCS_URL} target="_blank" rel="noreferrer" className={buttonVariants({ size: "page", variant: "outline" })}>
          Your own app
          <ExternalMark />
        </a>
        {canLink ? (
          <Link {...at.settings("otterflo-cloud")} className={buttonVariants({ size: "page" })}>
            {linked ? "Otterflo Cloud" : "Link this server"}
          </Link>
        ) : null}
      </div>
    </>
  );
}

// Connected -------------------------------------------------------------------------------------

export interface RepoRow {
  repo: string;
  /** From GitHub's list, when the person may read it. */
  github: GithubRepository | null;
  mount: RepoMount | null;
}

/**
 * The rows: every repo the App sees (owners and admins), then the repos in Files it no
 * longer sees (taken off the app's repositories on GitHub), by name; else the repos in Files.
 */
export function repoRows(repositories: readonly GithubRepository[] | undefined, mounts: readonly RepoMount[] | undefined): RepoRow[] {
  const byRepo = new Map((mounts ?? []).map((mount) => [mount.repo.toLowerCase(), mount]));
  if (repositories) {
    const seen = new Set(repositories.map((github) => github.repo.toLowerCase()));
    const gone = (mounts ?? []).filter((mount) => !seen.has(mount.repo.toLowerCase())).sort((a, b) => a.repo.localeCompare(b.repo));
    return [
      ...repositories.map((github) => ({ repo: github.repo, github, mount: byRepo.get(github.repo.toLowerCase()) ?? null })),
      ...gone.map((mount) => ({ repo: mount.repo, github: null, mount })),
    ];
  }
  return (mounts ?? []).map((mount) => ({ repo: mount.repo, github: null, mount }));
}

/** The repos the app sees, where each is in Files, and "Add to Files" for one that isn't. Members see those in Files. */
function Repos({ workspaceId, manage, manageUrl }: { workspaceId: string; manage: boolean; manageUrl: string }) {
  const title = useId();
  const repositories = useQuery({ ...repositoriesQuery(workspaceId), enabled: manage });
  const mounts = useQuery(mountsQuery(workspaceId));
  const [adding, setAdding] = useState<GithubRepository | null>(null);
  const rows = useMemo(() => repoRows(manage ? repositories.data : undefined, mounts.data), [manage, repositories.data, mounts.data]);
  const loading = (manage && repositories.isPending) || mounts.isPending;
  const failed = [manage ? repositories : null, mounts].find((query) => query?.error && !isUnavailable(query.error));
  const inFiles = rows.filter((row) => row.mount).length;
  // A repo in Files that the app no longer sees isn't shared with it.
  const shared = rows.filter((row) => row.github).length;
  return (
    <section aria-labelledby={title} className="flex min-w-0 flex-col">
      <SectionTitle
        id={title}
        note={!loading && rows.length > 0 ? <span className="tabular-nums">{manage ? `${shared} shared with Otterflo, ${inFiles} in Files` : `${inFiles} in Files`}</span> : null}
        action={
          manage ? (
            <a href={manageUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "ghost" })}>
              Share more from GitHub
              <ExternalMark />
            </a>
          ) : null
        }
      >
        Repos
      </SectionTitle>
      {loading ? (
        <div role="status" aria-label="Loading the repos" className="flex flex-col">
          {[160, 120, 190].map((width) => (
            <div key={width} className="flex h-[54px] items-center gap-3">
              <Skeleton className="size-7 rounded-[7px]" />
              <Skeleton className="h-2.5" style={{ width }} />
            </div>
          ))}
        </div>
      ) : failed ? (
        <p className="flex min-h-11 flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
          The repos didn’t load. {failureText(failed.error, "Try again in a moment.")}
          <Button variant="outline" size="sm" onClick={() => void failed.refetch()}>
            Try again
          </Button>
        </p>
      ) : rows.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{manage ? "The app can’t see any repos yet. Share some from GitHub." : "No repos are in Files yet."}</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row) => (
            <li key={row.repo}>
              <Repo row={row} manage={manage} workspaceId={workspaceId} onAdd={() => row.github && setAdding(row.github)} />
            </li>
          ))}
        </ul>
      )}
      <AddToFilesDialog
        repository={adding}
        mounts={mounts.data ?? []}
        onClose={() => setAdding(null)}
        onAdded={(mount) => {
          setAdding(null);
          openRepoFolderWhenThere(workspaceId, mount.path);
        }}
      />
    </section>
  );
}

/** A repo. One that is in Files leads to its folder there. */
function Repo({ row: { repo, github, mount }, manage, workspaceId, onAdd }: { row: RepoRow; manage: boolean; workspaceId: string; onAdd: () => void }) {
  const { byRoot } = useTeamsByRoot();
  const team = mount ? [...byRoot.values()].find((each) => each.id === mount.teamId) : undefined;
  // Taken off the app's repositories on GitHub: it stays in Files, and can't be read.
  const removed = mount?.statusReason === "removed_from_app";
  const parts = mount ? pathParts(mount.path) : [];
  // The folder has the repo's name, unless someone gave it another one or put it deeper.
  const isPlain = parts.length === 2 && parts[1] === repo.split("/").at(-1);
  const facts = [mount && !isPlain ? parts.join(" / ") : null, github?.language, github?.defaultBranch ?? mount?.defaultBranch, updatedAgo(github?.pushedAt)].filter((fact): fact is string => Boolean(fact));
  const note = facts.length ? facts : github?.private ? ["Private"] : [];
  const pulls = mount?.openPullRequests;
  const add = !mount && manage && github;
  let tags: ReactNode = null;
  if (removed) tags = <Tag tone="red">Not shared anymore</Tag>;
  else if (pulls) tags = <Tag tone="gray">{pulls === 1 ? "1 open pull request" : `${pulls} open pull requests`}</Tag>;
  else if (add) {
    tags = (
      <Button variant="outline" onClick={onAdd} aria-label={`Add ${repo} to Files`}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
        Add to Files
      </Button>
    );
  }
  return (
    <ListRow
      picture={<RepoFolderIcon className="size-7" />}
      title={repo}
      note={removed ? ["Not shared with the app on GitHub"] : note}
      tags={tags}
      place={mount ? { icon: <TeamFolderSquare team={team ?? null} size={14} />, name: team?.name ?? parts[0] ?? "" } : undefined}
      render={mount ? <Link {...at.home()} onClick={() => openRepoFolderWhenThere(workspaceId, mount.path)} /> : undefined}
    />
  );
}
