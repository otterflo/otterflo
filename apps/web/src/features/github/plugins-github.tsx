import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Add01Icon,
  AlertCircleIcon,
  ArrowRight01Icon,
  Cancel01Icon,
  CloudIcon,
  FolderLibraryIcon,
  GitBranchIcon,
  GitPullRequestIcon,
  HugeiconsIcon,
  LeftToRightListBulletIcon,
  MoreHorizontalIcon,
  Tick02Icon,
  Upload04Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError } from "@/features/settings/settings-page";
import { cloudLinkQuery } from "@/features/cloud/api";
import { githubStatusQuery, isUnavailable, mountsQuery, repositoriesQuery, useDisconnectGithub, useInstallGithub } from "./api";
import { AddToFilesDialog } from "./add-to-files-dialog";
import { languageColor, updatedAgo } from "./format";
import { ExternalMark, GithubTile, PathChip, RepoFolderIcon } from "./github-bits";
import { openRepoFolderWhenThere } from "./repo-folders";
import type { GithubInstallation, GithubRepository, GithubStatus, RepoMount } from "./types";

/** GitHub's page for the installation: where people share more repos or uninstall. */
export function installationUrl(installation: GithubInstallation): string {
  return installation.account.type === "Organization"
    ? `https://github.com/organizations/${encodeURIComponent(installation.account.login)}/settings/installations/${encodeURIComponent(installation.id)}`
    : `https://github.com/settings/installations/${encodeURIComponent(installation.id)}`;
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/**
 * The Plugins activity, GitHub (W113a, W113b): install the app, then each repo it can see,
 * where it is in Files, and "Add to Files" for the ones that aren't. Through Otterflo Cloud,
 * the same card installs Otterflo's App (W134), and an account another workspace has comes back
 * as a card under it.
 */
export function GithubSection() {
  const { workspace } = useActiveWorkspace();
  const status = useQuery(githubStatusQuery(workspace.id));
  const [inUse, setInUse] = useState<{ login: string | null } | null>(null);
  useInstallResult({ onInUse: setInUse });
  const manage = canManageWorkspace(workspace.role);
  if (status.isPending) return <GithubCardSkeleton />;
  if (status.isError && !isUnavailable(status.error)) return <LoadError error={status.error} onRetry={() => void status.refetch()} />;
  return (
    <div className="flex flex-col gap-6">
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
 * `?github=connected` or `?github=error&reason=…`, from GitHub's install page: said once. An
 * account another workspace has is shown as W134's card in GitHub's section (`onInUse`); on the
 * Plugins list, which the install comes back to, it opens that section with the answer.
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
    else toast.error("GitHub didn't connect", { description: result.reason ?? "Try installing the app again." });
    void navigate({ to: ".", search: {}, replace: true });
    // Once per answer: `key` names it.
  }, [key, navigate]);
}

/** W134: back from GitHub with an account another Otterflo workspace has. Try again installs again. */
export function InstallationInUse({ login, workspaceId, manage, onTryAgain }: { login: string | null; workspaceId: string; manage: boolean; onTryAgain: () => void }) {
  const install = useInstallGithub(workspaceId);
  return (
    <div role="alert" className="flex items-center gap-3 rounded-lg border border-destructive/20 bg-destructive/5 py-3 pr-3 pl-4">
      <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.8} aria-hidden className="size-4.5 shrink-0 text-destructive" />
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <p className="text-sm font-medium text-foreground">{login ?? "This GitHub account"} is linked to another Otterflo workspace</p>
        <p className="text-xs text-muted-foreground">One GitHub account works with one workspace. Remove it there first, then install again.</p>
      </div>
      {manage ? (
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2.5"
          loading={install.isPending}
          onClick={() => {
            onTryAgain();
            install.mutate(undefined, { onError: (error) => toast.error(error.message) });
          }}
        >
          Try again
        </Button>
      ) : null}
    </div>
  );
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
  if (!status?.configured) return <NotSetUpCard />;
  if (!installation) return <InstallCard cloud={status.provider === "cloud"} manage={manage} workspaceName={workspaceName} workspaceId={workspaceId} />;
  return <ConnectedCard installation={installation} manage={manage} workspaceId={workspaceId} />;
}

function GithubCardSkeleton() {
  return (
    <div aria-hidden className="flex h-[72px] items-center gap-3 rounded-xl border border-border px-4">
      <Skeleton className="size-9 rounded-lg" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-2.5 w-72" />
      </div>
    </div>
  );
}

// --- W113a: not connected -------------------------------------------------------------------------

const STEPS: Array<{ label: string; icon: ReactNode }> = [
  // "Install Otterflo’s app" through Otterflo Cloud (W134).
  { label: "Install the app", icon: <GithubTile size={32} className="size-12 rounded-xl [&_svg]:size-6" /> },
  {
    label: "Pick repos to share",
    icon: (
      <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-background text-tint-foreground">
        <HugeiconsIcon icon={LeftToRightListBulletIcon} strokeWidth={1.75} aria-hidden className="size-6" />
      </span>
    ),
  },
  {
    label: "Put each one in a folder",
    icon: (
      <span className="flex size-12 items-center justify-center rounded-xl bg-tint text-tint-foreground">
        <RepoFolderIcon className="size-6" />
      </span>
    ),
  },
];

// The push rule (contracts/github.md, "The push rule"): pushes to its own branch go without asking, people
// review at the pull request, and rewriting a branch asks first.
const CAN = ["Read code and check results", "Push to its own otterflo/… branches", "Open pull requests and comment"];
const NEVER = ["Rewrites a branch without asking", "Merges without your OK, or pushes to main", "Sees repos you didn't pick"];

/** W113a, or W134 through Otterflo Cloud: its badge, its line, and how it shows on GitHub. */
function InstallCard({ cloud, manage, workspaceName, workspaceId }: { cloud: boolean; manage: boolean; workspaceName: string; workspaceId: string }) {
  const install = useInstallGithub(workspaceId);
  const subtitle = !manage
    ? `An owner or admin can install it, to put ${workspaceName}'s repos in Files.`
    : cloud
      ? `Put ${workspaceName}’s repos in Files with Otterflo’s GitHub App. Otterflo Cloud asks you to confirm, then GitHub opens.`
      : `Put ${workspaceName}'s repos in Files. Agents work on them in branches and pull requests.`;
  const card = (
    <section aria-label="GitHub" className="flex flex-col rounded-xl border border-border">
      <div className="flex items-center gap-3 px-4 py-4">
        <GithubTile />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-baseline gap-2">
            <h2 className="text-sm font-semibold">GitHub</h2>
            <span className="text-xs text-muted-foreground">Not connected</span>
            {cloud ? (
              <span className="flex h-4.5 items-center gap-1 self-center rounded-[4px] bg-tint px-1.5 text-2xs font-medium text-primary">
                <HugeiconsIcon icon={CloudIcon} strokeWidth={2.2} aria-hidden className="size-[11px]" />
                Through Otterflo Cloud
              </span>
            ) : null}
          </div>
          <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
        </div>
        {manage ? (
          <Button loading={install.isPending} onClick={() => install.mutate(undefined, { onError: (error) => toast.error(error.message) })}>
            Install on GitHub
            <ExternalMark />
          </Button>
        ) : null}
      </div>
      <ol className="flex items-start justify-between border-y border-border bg-sidebar px-14 py-5">
        {STEPS.map((step, index) => (
          <li key={step.label} className="contents">
            {index > 0 ? <StepArrow /> : null}
            <div className="flex w-44 flex-col items-center gap-2.5">
              <span className="relative">
                {step.icon}
                <span className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground ring-2 ring-sidebar">
                  {index + 1}
                </span>
              </span>
              <span className="text-sm text-foreground">{cloud && index === 0 ? "Install Otterflo’s app" : step.label}</span>
            </div>
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-6 px-4 pt-4 pb-4">
        <PromiseList title="The app can" items={CAN} icon={Tick02Icon} tone="text-success" />
        <PromiseList title="It never" items={NEVER} icon={Cancel01Icon} tone="text-destructive" />
      </div>
    </section>
  );
  if (!cloud) return card;
  return (
    <div className="flex flex-col gap-6">
      {card}
      <BotLine />
    </div>
  );
}

/** W134's line under the card: on GitHub the App acts as itself; commits stay the agent's, for its person. */
function BotLine() {
  const { me } = useActiveWorkspace();
  const name = me?.user?.name || null;
  return (
    <p className="flex items-center gap-2.5 px-1 text-xs text-muted-foreground">
      <GithubTile size={20} className="rounded-lg [&_svg]:size-[11px]" />
      <span>
        On GitHub, pushes and pull requests show as <span className="font-medium text-foreground">otterflo[bot]</span>. Commits stay “Agent for {name ?? "you"}”.
      </span>
    </p>
  );
}

/**
 * A GitHub App of the server's own (`GITHUB_PROVIDER=direct`): how to register it and the API's
 * settings for it (`GITHUB_APP_ID`, its key, webhook secret and OAuth client), in
 * docs/self-hosting/github.md.
 */
export const OWN_GITHUB_APP_DOCS_URL = "https://github.com/otterflo/otterflo/blob/main/docs/self-hosting/github.md";

/**
 * W134's dashed card: no GitHub App on this server and GitHub through Otterflo Cloud isn't on.
 * Server admins get Link this server first (Settings › Otterflo Cloud), then a GitHub App of their own.
 */
function NotSetUpCard() {
  const link = useQuery(cloudLinkQuery());
  const canLink = link.data?.canManage === true && link.data.mode === "self_hosted";
  const linked = link.data?.status === "linked";
  return (
    <section aria-label="GitHub" className="flex items-center gap-3 rounded-lg border border-dashed border-border-focus bg-background px-4 py-3.5">
      <GithubTile className="opacity-45" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 className="text-sm font-semibold">GitHub isn’t set up on this server</h2>
        <p className="text-xs text-muted-foreground">Use Otterflo’s app through Otterflo Cloud, or register a GitHub App of your own.</p>
      </div>
      <a href={OWN_GITHUB_APP_DOCS_URL} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "ghost" }), "shrink-0 px-2.5")}>
        Your own app
        <ExternalMark />
      </a>
      {canLink ? (
        <Link {...at.settings("otterflo-cloud")} className={cn(buttonVariants(), "shrink-0 pr-2 pl-3")}>
          {linked ? "Otterflo Cloud" : "Link this server"}
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden data-icon="inline-end" className="size-3.5" />
        </Link>
      ) : null}
    </section>
  );
}

function StepArrow() {
  return (
    <svg aria-hidden viewBox="0 0 40 8" className="mt-5 h-2 w-10 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.25">
      <path d="M0 4h38M35 1l3 3-3 3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PromiseList({ title, items, icon, tone }: { title: string; items: string[]; icon: IconSvgElement; tone: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs text-muted-foreground">{title}</h3>
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <li key={item} className="flex items-center gap-2.5 text-sm text-foreground">
            <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden className={cn("size-3.5 shrink-0", tone)} />
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

// --- W113b: connected ---------------------------------------------------------------------------

const FACTS: Array<{ label: string; icon: IconSvgElement }> = [
  { label: "Every change gets its own branch", icon: GitBranchIcon },
  { label: "You review at the pull request", icon: Upload04Icon },
  { label: "Pull requests link to their task", icon: GitPullRequestIcon },
  { label: "Access follows the folder", icon: FolderLibraryIcon },
];

function ConnectedCard({ installation, manage, workspaceId }: { installation: GithubInstallation; manage: boolean; workspaceId: string }) {
  const disconnect = useDisconnectGithub(workspaceId);
  const manageUrl = installationUrl(installation);
  const by = installation.installedBy ? ` · installed by ${installation.installedBy.name} on ${DAY.format(new Date(installation.createdAt))}` : "";
  return (
    <section aria-label="GitHub" className="flex flex-col overflow-hidden rounded-xl border border-border">
      <div className="flex items-center gap-3 px-4 py-4">
        <GithubTile />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-baseline gap-2">
            <h2 className="text-sm font-semibold">GitHub</h2>
            {installation.suspended ? (
              <span className="flex items-center gap-1 text-xs text-warning">
                <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                Suspended on GitHub
              </span>
            ) : (
              <span className="flex items-center gap-1 text-xs text-success">
                <span aria-hidden className="size-1.5 rounded-full bg-success" />
                Connected
              </span>
            )}
          </div>
          <p className="truncate text-xs text-muted-foreground">
            The Otterflo app on github.com/{installation.account.login}
            {by}
          </p>
        </div>
        <a href={manageUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
          Manage on GitHub
          <ExternalMark />
        </a>
        {manage ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More for GitHub" />}>
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                variant="destructive"
                onClick={() =>
                  disconnect.mutate(undefined, {
                    onSuccess: () => toast("GitHub is disconnected", { description: "Repos stay in Files until it's installed again." }),
                    onError: (error) => toast.error(error.message),
                  })
                }
              >
                Disconnect
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <ul className="flex items-center gap-5 border-y border-border bg-sidebar px-4 py-2.5">
        {FACTS.map((fact) => (
          <li key={fact.label} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={fact.icon} strokeWidth={1.5} aria-hidden className="size-3.5 shrink-0" />
            {fact.label}
          </li>
        ))}
      </ul>
      <RepoTable workspaceId={workspaceId} manage={manage} manageUrl={manageUrl} />
    </section>
  );
}

export interface RepoRow {
  repo: string;
  /** From GitHub's list, when the person may read it. */
  github: GithubRepository | null;
  mount: RepoMount | null;
}

/**
 * The table's rows: every repo the App sees (owners and admins), then the repos in Files it no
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

function RepoTable({ workspaceId, manage, manageUrl }: { workspaceId: string; manage: boolean; manageUrl: string }) {
  const repositories = useQuery({ ...repositoriesQuery(workspaceId), enabled: manage });
  const mounts = useQuery(mountsQuery(workspaceId));
  const [adding, setAdding] = useState<GithubRepository | null>(null);
  const rows = useMemo(() => repoRows(manage ? repositories.data : undefined, mounts.data), [manage, repositories.data, mounts.data]);
  const loading = (manage && repositories.isPending) || mounts.isPending;
  const error = (manage ? repositories.error : null) ?? mounts.error;
  const inFiles = rows.filter((row) => row.mount).length;
  // The repos the app sees: a repo in Files it no longer sees isn't shared with it.
  const shared = rows.filter((row) => row.github).length;
  return (
    <>
      <div role="table" aria-label="Repositories" className="flex flex-col">
        <div role="row" className="flex h-8 items-center border-b border-border px-4 text-xs text-muted-foreground">
          <span role="columnheader" className="flex-1">Repository</span>
          <span role="columnheader" className="w-[276px]">In the workspace</span>
          <span role="columnheader" className="w-[242px]">Pull requests</span>
        </div>
        {loading ? (
          <div aria-hidden className="flex flex-col">
            {[0, 1, 2].map((index) => (
              <div key={index} className="flex h-[61px] items-center gap-3 border-b border-border px-4">
                <Skeleton className="size-8 rounded-lg" />
                <Skeleton className="h-2.5 w-40" />
              </div>
            ))}
          </div>
        ) : error && !isUnavailable(error) ? (
          <div className="border-b border-border px-4 py-3">
            <p className="text-sm text-destructive">{error.message}</p>
          </div>
        ) : rows.length === 0 ? (
          <p className="border-b border-border px-4 py-5 text-sm text-muted-foreground">
            {manage ? "The app can't see any repos yet. Share some from GitHub." : "No repos are in Files yet."}
          </p>
        ) : (
          rows.map((row) => <RepoTableRow key={row.repo} row={row} manage={manage} workspaceId={workspaceId} onAdd={() => row.github && setAdding(row.github)} />)
        )}
      </div>
      <div className="flex h-10 items-center justify-between gap-4 px-4">
        {manage ? (
          <a href={manageUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-sm text-link hover:underline">
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            Share more repos from GitHub
            <ExternalMark />
          </a>
        ) : (
          <span />
        )}
        {!loading && rows.length > 0 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            {manage ? `${shared} ${shared === 1 ? "repo" : "repos"} shared with Otterflo · ${inFiles} in Files` : `${inFiles} in Files`}
          </span>
        ) : null}
      </div>
      <AddToFilesDialog
        repository={adding}
        mounts={mounts.data ?? []}
        onClose={() => setAdding(null)}
        onAdded={(mount) => {
          setAdding(null);
          openRepoFolderWhenThere(workspaceId, mount.path);
        }}
      />
    </>
  );
}

function RepoTableRow({ row, manage, workspaceId, onAdd }: { row: RepoRow; manage: boolean; workspaceId: string; onAdd: () => void }) {
  const { byRoot } = useTeamsByRoot();
  const team = row.mount ? [...byRoot.values()].find((each) => each.id === row.mount?.teamId) : undefined;
  const github = row.github;
  const meta = [github?.language ?? null, github?.defaultBranch ?? row.mount?.defaultBranch ?? null, updatedAgo(github?.pushedAt)].filter(Boolean).join(" · ");
  const pulls = row.mount?.openPullRequests;
  return (
    <div role="row" className="flex h-[61px] items-center border-b border-border px-4">
      <div role="cell" className="flex min-w-0 flex-1 items-center gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground">
          <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.25">
            <rect x="3.5" y="2" width="9" height="12" rx="1.5" />
            <path d="M6 11.5h4" strokeLinecap="round" />
          </svg>
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-sm font-medium text-foreground">{row.repo}</span>
          {row.mount?.statusReason === "removed_from_app" ? (
            // Taken off the app's repositories on GitHub: it stays in Files, and can't be read.
            <span className="truncate text-xs text-warning">Not shared with the app on GitHub</span>
          ) : (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {github?.language ? <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: languageColor(github.language) }} /> : null}
              <span className="truncate">{meta || (github?.private ? "Private" : "")}</span>
            </span>
          )}
        </div>
      </div>
      <div role="cell" className="flex w-[276px] min-w-0 items-center">
        {row.mount ? (
          <PathChip path={row.mount.path} team={team} />
        ) : (
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            <span aria-hidden className="size-3 rounded-full border border-dashed border-muted-foreground" />
            Not in the workspace yet
          </span>
        )}
      </div>
      <div role="cell" className="flex w-[242px] items-center justify-between gap-3">
        {row.mount ? (
          pulls ? (
            <span className="flex items-center gap-1.5 text-sm text-foreground">
              <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.5} aria-hidden className="size-4 text-success" />
              {pulls} open
            </span>
          ) : pulls === 0 ? (
            <span className="text-sm text-muted-foreground">None open</span>
          ) : (
            <span className="text-sm text-muted-foreground">—</span>
          )
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
        )}
        {row.mount ? (
          <Link {...at.home()} onClick={() => openRepoFolderWhenThere(workspaceId, row.mount!.path)} className="flex items-center gap-0.5 text-sm font-medium text-link hover:underline">
            Open
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-4" />
          </Link>
        ) : manage && github ? (
          <Button onClick={onAdd} aria-label={`Add ${row.repo} to Files`}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
            Add to Files
          </Button>
        ) : null}
      </div>
    </div>
  );
}

