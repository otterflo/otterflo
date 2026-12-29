import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { OtterAppIcon } from "@otterflo/ui/components/otter-app-icon";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tag } from "@otterflo/ui/components/tag";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import {
  ArrowRight01Icon,
  FolderOpenIcon,
  GitBranchIcon,
  HugeiconsIcon,
  Idea01Icon,
  PauseIcon,
  PlayIcon,
  SquareLock02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { OutLink } from "@/features/cloud/cloud-bits";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { MyFilesSquare } from "@/features/files/from-chats";
import { isMyFilesRoot } from "@/features/files/my-files";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { modelProvidersQuery } from "@/features/settings/api";
import { canManageWorkspace } from "@/features/settings/permissions";
import { ProviderLogo } from "@/features/settings/provider-logo";
import { CardHead, CardHeadSkeleton, CardStrip, LoadError, SettingsCard, SettingsPage, SettingsRow, SkeletonRows } from "@/features/settings/settings-page";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { shareRoots } from "@/lib/tree/tree-state";
import { AgentsCard } from "./agents-card";
import { desktopAgents } from "./agents-model";
import { bridgeErrorMessage, type DesktopDrive, type DriveSyncStatus } from "./bridge";
import { ClaudeCodeMark, useClaudeCodeActions } from "./claude-code-actions";
import { folderStrip, folderTarget } from "./folder";
import { FinderFolder } from "./folder-glyphs";
import { driveFor, formatBytes, shortDate, syncTag } from "./format";
import { MacRunsCard } from "./mac-runs-card";
import { panels } from "./panels";
import { revealLabel } from "./platform";
import { useBridge, useDesktopDrives, useDesktopPlatform, useFolderStatus, useKeepOnThisMac, useMacRuns, useSyncStatus } from "./queries";

/** How to use a Max, Ultra or Team plan's API credits: an API key from the linked Console organization. */
export const PLAN_API_KEY_URL = "https://docs.claude.com/en/api/getting-started";

const say = (error: unknown) => toast.error(bridgeErrorMessage(error));

/**
 * Settings › This computer (D16): this workspace's drive on this computer (sync, its team folders, Keep on
 * this computer), its Claude Code connection, and what runs Otterflo itself starts.
 */
export function ThisMacPage() {
  const { me, workspace } = useActiveWorkspace();
  const bridge = useBridge();
  const platform = useDesktopPlatform();
  const drives = useDesktopDrives();
  const sync = useSyncStatus();
  const claude = useClaudeCodeActions();
  const drive = driveFor(drives.data, workspace.id, me.user.id);
  const status = sync.data?.find((item) => item.driveId === drive?.id);
  const device = claude.status.data?.device ?? "This computer";
  // D19: tasks and chats the person starts can run here with their own Claude Code or Codex (and chats with Antigravity).
  const macRuns = useMacRuns(workspace.id, me.user.id);
  const manages = canManageWorkspace(workspace.role);

  return (
    <SettingsPage
      title="This computer"
      // The computer's name comes a moment later: its line is there from the start, so nothing moves.
      description={claude.status.isPending ? "\u00a0" : drive?.on ? `${device} · settings for the ${workspace.name} ${drive.mode === "folder" ? "folder" : "drive"}` : device}
    >
      {drives.isPending ? (
        <CardHeadSkeleton />
      ) : drives.isError ? (
        <LoadError error={new Error(bridgeErrorMessage(drives.error))} onRetry={() => void drives.refetch()} />
      ) : !drive?.on ? (
        <NotHere drive={drive} />
      ) : drive.mode === "folder" ? (
        <FolderCard drive={drive} status={status} />
      ) : (
        <SyncCard drive={drive} status={status} />
      )}

      {/* An app with the Agents card shows Claude Code there, one place per agent. */}
      {drive?.on && !desktopAgents() ? <ClaudeCodeCard drive={drive} claude={claude} /> : null}

      {drive?.on ? <AgentsCard workspaceId={workspace.id} userId={me.user.id} displayRoot={drive.displayPath} /> : null}

      {drive?.on && macRuns.data ? <MacRunsCard macRuns={macRuns.data} workspaceId={workspace.id} userId={me.user.id} device={device} /> : null}

      {/* D19 leaves out the plan's API key tip: with Run my tasks on this computer, the plan works directly. */}
      <RunsOtterfloStarts workspaceId={workspace.id} manages={manages} planTip={!(drive?.on && macRuns.data)} antigravity={platform.os === "macos"} />

      <section aria-label="Run agents on this computer">
        <SettingsCard>
          <CardHead
            mark={<ColorIcon name="computer" size={32} />}
            title="Run agents on this computer"
            line={`Turns this computer into a runner for ${workspace.name}, shown in Settings › Runners. Uses the workspace’s keys, in sandboxes.`}
            action={
              manages ? (
                <Link {...at.settings("runners/new")} className={cn(buttonVariants({ variant: "outline" }))}>
                  Set up
                </Link>
              ) : null
            }
          />
          {manages ? null : <CardStrip icon={SquareLock02Icon}>Only owners and admins add runners.</CardStrip>}
        </SettingsCard>
      </section>
      {claude.dialog}
    </SettingsPage>
  );
}

/** This workspace isn't on this computer yet: turn its drive on, or where there are no drives (Windows, Linux) pick its folder. */
function NotHere({ drive }: { drive: DesktopDrive | undefined }) {
  const { me, workspace } = useActiveWorkspace();
  const bridge = useBridge();
  const platform = useDesktopPlatform();
  const [turning, setTurning] = useState(false);
  const turnOn = () => {
    setTurning(true);
    void bridge
      .setDrive(workspace.id, true, { userId: me.user.id })
      .catch(say)
      .finally(() => setTurning(false));
  };
  return (
    <section aria-label="Sync">
      <SettingsCard>
        {platform.drives ? (
          <CardHead
            mark={<OtterAppIcon size={36} />}
            title={`${workspace.name} isn’t a drive on this computer`}
            line="Turn it on to see its files in Finder and work on them with Claude Code."
            action={
              <Button shortcut="mod+enter" loading={turning} onClick={turnOn}>
                Turn on
              </Button>
            }
          />
        ) : (
          <CardHead
            mark={<FinderFolder size={40} />}
            title={`${workspace.name} isn’t on this computer yet`}
            line={`Make it a workspace folder to see its files in ${platform.fileManager} and work on them with your own agents.`}
            action={
              <Link {...(drive ? folderTarget(drive.id) : at.drives())} className={cn(buttonVariants())}>
                Set up a folder
              </Link>
            }
          />
        )}
      </SettingsCard>
    </section>
  );
}

/** How the drive or the folder syncs. A conflict can be resolved right here. */
function SyncButtons({ status, children }: { status: DriveSyncStatus | undefined; children?: ReactNode }) {
  const bridge = useBridge();
  const paused = status?.state === "paused";
  return (
    <>
      {status?.conflicts.length ? (
        <Button variant="outline" onClick={() => panels.openConflict()}>
          Resolve
        </Button>
      ) : null}
      <Button variant="outline" shortcut="shift+mod+p" onClick={() => void bridge.pauseSync(!paused).catch(say)}>
        <HugeiconsIcon icon={paused ? PlayIcon : PauseIcon} strokeWidth={1.75} data-icon="inline-start" />
        {paused ? "Resume syncing" : "Pause syncing"}
      </Button>
      {children}
    </>
  );
}

function SyncCard({ drive, status }: { drive: DesktopDrive; status: DriveSyncStatus | undefined }) {
  const keepOnThisMac = useKeepOnThisMac();
  const tree = useTreeState();
  const teams = useTeamsByRoot();
  // Team folders in the teams' order, then My files (no team's: contracts/product-api.md, "My files").
  const rank = (id: string) => (teams.order.includes(id) ? teams.order.indexOf(id) : Number.MAX_SAFE_INTEGER);
  const roots = [...shareRoots(tree)].sort((a, b) => rank(a.id) - rank(b.id));
  const online = drive.total !== null && drive.onThisMac !== null ? Math.max(0, drive.total - drive.onThisMac) : null;
  const tag = syncTag(status);
  const keep = (path: string, on: boolean) => void keepOnThisMac.mutateAsync({ drive, path, keep: on }).catch(say);
  return (
    <section aria-label="Sync">
      <SettingsCard>
        <CardHead
          mark={<OtterAppIcon size={36} />}
          title="Sync"
          status={<Tag tone={tag.tone}>{tag.text}</Tag>}
          line={
            <span className="wrap-anywhere">
              {formatBytes(drive.onThisMac)} on this computer
              {online !== null ? ` · ${formatBytes(online)} online-only` : ""}
              {drive.displayPath ? ` · ${drive.displayPath}` : ""}
            </span>
          }
          action={<SyncButtons status={status} />}
        />
        <div role="table" aria-label="Team folders">
          <div role="row" className="flex min-h-9 items-center justify-between gap-4 border-t border-border px-5 text-xs text-muted-foreground">
            <span role="columnheader">Every team folder syncs</span>
            <span role="columnheader" className="shrink-0">
              Keep on this Mac
            </span>
          </div>
          {roots.length === 0 ? (
            <div className="border-t border-border">
              <SkeletonRows rows={3} height="h-11" />
            </div>
          ) : (
            roots.map((root) => {
              const folder = drive.path ? `${drive.path}/${root.name}` : null;
              const isKept = drive.keepOnThisMac || (folder !== null && drive.kept.includes(folder));
              return (
                <div role="row" key={root.id} onPointerEnter={showCutText} className="flex min-h-11 items-center gap-4 border-t border-border px-5 py-1.5">
                  <span role="cell" className="flex min-w-0 flex-1 items-center gap-3">
                    {isMyFilesRoot(root) ? <MyFilesSquare size={20} /> : <TeamFolderSquare team={teams.byRoot.get(root.id)} size={20} />}
                    <span {...CUT} className="truncate text-sm">
                      {root.name}
                    </span>
                  </span>
                  <span role="cell" className="flex shrink-0">
                    <Switch
                      checked={isKept}
                      disabled={drive.keepOnThisMac || folder === null}
                      onCheckedChange={(on) => folder && keep(folder, on)}
                      aria-label={`Keep ${root.name} on this Mac`}
                    />
                  </span>
                </div>
              );
            })
          )}
        </div>
        {drive.keepOnThisMac ? (
          <CardStrip action={<TextLink {...at.drives()}>Change it in Drives</TextLink>}>All of {drive.name} is kept on this Mac.</CardStrip>
        ) : null}
      </SettingsCard>
    </section>
  );
}

/** A small blue link with an arrow, at the end of a strip. */
function TextLink({ children, ...to }: { to: string; params?: Record<string, string>; children: ReactNode }) {
  return (
    <Link {...to} className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
      {children}
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2.25} aria-hidden className="size-3" />
    </Link>
  );
}

/**
 * D22b: the workspace folder's card, with the same header as its own page (D18b): the folder,
 * how it syncs, Pause syncing and Show in (the computer's file manager); then a strip of its
 * team folders and repos that links to the tree on this computer.
 */
function FolderCard({ drive, status }: { drive: DesktopDrive; status: DriveSyncStatus | undefined }) {
  const bridge = useBridge();
  const platform = useDesktopPlatform();
  const folder = useFolderStatus(drive);
  const teams = useTeamsByRoot();
  const strip = folder.data ? folderStrip(folder.data.rows) : null;
  const teamOf = (name: string) => [...teams.byRoot.values()].find((team) => team.name.toLowerCase() === name.toLowerCase());
  const bytes = folder.data?.spaceUsed ?? drive.onThisMac;
  const tag = syncTag(status);
  return (
    <section aria-label="Sync">
      <SettingsCard>
        <CardHead
          mark={<FinderFolder size={40} />}
          title={drive.displayPath}
          status={<Tag tone={tag.tone}>{tag.text}</Tag>}
          line={`Workspace folder${bytes !== null && bytes !== undefined ? ` · ${formatBytes(bytes)}` : ""}`}
          action={
            <SyncButtons status={status}>
              {/* "Show in Finder", "Show in File Explorer", "Show in Files". */}
              <Button variant="outline" onClick={() => drive.path && void bridge.revealInFinder(drive.path).catch(say)}>
                <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} data-icon="inline-start" />
                {revealLabel(platform)}
              </Button>
            </SyncButtons>
          }
        />
        <CardStrip action={<TextLink {...folderTarget(drive.id)}>The tree on this computer</TextLink>}>
          {strip ? (
            <span className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
              <span className="flex flex-wrap items-center gap-1.5">
                {strip.teams.map((row) => (
                  <TeamFolderSquare key={row.path} team={teamOf(row.name)} size={16} className={cn(row.state === "leftOut" && "opacity-45")} />
                ))}
              </span>
              <span>{strip.teamsText}</span>
              {strip.reposText ? (
                <span className="flex items-center gap-1.5">
                  <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
                  {strip.reposText}
                </span>
              ) : null}
            </span>
          ) : (
            <Skeleton className="h-3 w-56 max-w-full" />
          )}
        </CardStrip>
      </SettingsCard>
    </section>
  );
}

/** Claude Code's connection, in an app from before the Agents card. */
function ClaudeCodeCard({ drive, claude }: { drive: DesktopDrive; claude: ReturnType<typeof useClaudeCodeActions> }) {
  const installed = claude.status.data?.installed;
  return (
    <section aria-label="Claude Code">
      <SettingsCard>
        <CardHead
          mark={<ClaudeCodeMark size={32} />}
          title="Claude Code"
          status={drive.claudeCode ? <Tag tone="green">{drive.mode === "folder" ? "Connected to this folder" : "Connected to this drive"}</Tag> : <Tag tone="gray">Not connected</Tag>}
          line={
            drive.claudeCode
              ? `Your own Claude Code, on your own plan · token made for this computer on ${shortDate(drive.claudeCode.connectedAt)}`
              : installed
                ? "Your own Claude Code, on your own plan, can work on this drive’s files and tasks."
                : "Claude Code isn’t installed on this computer."
          }
          action={
            drive.claudeCode ? (
              <>
                <Button variant="outline" onClick={() => void claude.actions.reconnect(drive)}>
                  Reconnect
                </Button>
                <Button variant="destructive" onClick={() => void claude.actions.disconnect(drive)}>
                  Remove
                </Button>
              </>
            ) : installed ? (
              <Button variant="outline" onClick={() => claude.actions.connect(drive)}>
                Connect
              </Button>
            ) : (
              <Link {...at.claudeCode()} className={cn(buttonVariants({ variant: "outline" }))}>
                Get Claude Code
              </Link>
            )
          }
        />
      </SettingsCard>
    </section>
  );
}

/** Runs Otterflo starts use the workspace's provider key, never the person's Claude Code, Codex or Antigravity (the Mac's only; D16, D19). */
function RunsOtterfloStarts({ workspaceId, manages, planTip, antigravity }: { workspaceId: string; manages: boolean; planTip: boolean; antigravity: boolean }) {
  const providers = useQuery(modelProvidersQuery(workspaceId));
  const anthropic = providers.data?.find((provider) => provider.provider === "anthropic" && !provider.included);
  return (
    <section aria-label="Runs Otterflo starts">
      <SettingsCard>
        <CardHead
          mark={<ColorIcon name="routines" size={32} />}
          title="Runs Otterflo starts"
          line={`Routines, teammates’ requests and anything sent to Otterflo cloud use the workspace’s API key, never your ${antigravity ? "Claude Code, Codex or Antigravity" : "Claude Code or Codex"}.`}
        />
        <div className="border-t border-border">
          <SettingsRow
            icon={<ProviderLogo provider="anthropic" size={20} />}
            label="Anthropic API key"
            description={
              providers.isPending
                ? "Settings › Models"
                : providers.isError
                  ? "Couldn’t load it · Settings › Models"
                  : anthropic
                    ? `${anthropic.label}${anthropic.addedBy ? ` · added by ${anthropic.addedBy.name}` : ""} · Settings › Models`
                    : "None yet · Settings › Models"
            }
            height={52}
            controlWidth="auto"
          >
            <Link {...at.settings("models")} className={cn(buttonVariants({ variant: "outline" }))}>
              {manages && providers.isSuccess ? (anthropic ? "Change" : "Add") : "Open"}
            </Link>
          </SettingsRow>
        </div>
        {planTip ? (
          <CardStrip icon={Idea01Icon} action={<OutLink href={PLAN_API_KEY_URL}>How to get it</OutLink>}>
            On a Max, Ultra or Team plan? Its monthly API credits work through an API key from the Claude Console organization linked to that plan.
          </CardStrip>
        ) : null}
      </SettingsCard>
    </section>
  );
}
