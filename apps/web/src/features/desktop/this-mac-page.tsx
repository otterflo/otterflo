import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Switch } from "@otterflo/ui/components/switch";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Alert02Icon,
  ArrowReloadHorizontalIcon,
  ArrowRight01Icon,
  ArrowUpRight01Icon,
  CheckmarkCircle02Icon,
  FolderOpenIcon,
  GitBranchIcon,
  HugeiconsIcon,
  Idea01Icon,
  PauseIcon,
  PlayIcon,
  RepeatIcon,
  ServerStack01Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { teamIconFor } from "@/lib/teams/team-icons";
import { shareRoots } from "@/lib/tree/tree-state";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { modelProvidersQuery } from "@/features/settings/api";
import { ProviderLogo } from "@/features/settings/provider-logo";
import { SettingsPage } from "@/features/settings/settings-page";
import { MyFilesSquare } from "@/features/files/from-chats";
import { isMyFilesRoot } from "@/features/files/my-files";
import { bridgeErrorMessage, type DesktopDrive } from "./bridge";
import { ClaudeCodeMark, useClaudeCodeActions } from "./claude-code-actions";
import { folderStrip, folderTarget } from "./folder";
import { FinderFolder } from "./folder-glyphs";
import { driveFor, formatBytes, shortDate, syncLine } from "./format";
import { AgentsCard } from "./agents-card";
import { desktopAgents } from "./agents-model";
import { MacRunsCard } from "./mac-runs-card";
import { revealLabel } from "./platform";
import { useBridge, useDesktopDrives, useDesktopPlatform, useFolderStatus, useMacRuns, useSyncStatus } from "./queries";

/** How to use a Max, Ultra or Team plan's API credits: an API key from the linked Console organization. */
export const PLAN_API_KEY_URL = "https://docs.claude.com/en/api/getting-started";

/**
 * Settings › This computer (D16): this workspace's drive on this computer (sync, its team folders, Keep on
 * this computer), its Claude Code connection, and what runs Otterflo itself starts.
 */
export function ThisMacPage() {
  const { me, workspace } = useActiveWorkspace();
  const bridge = useBridge();
  const navigate = useNavigate();
  const platform = useDesktopPlatform();
  const drives = useDesktopDrives();
  const sync = useSyncStatus();
  const claude = useClaudeCodeActions();
  const drive = driveFor(drives.data, workspace.id, me.user.id);
  const status = sync.data?.find((item) => item.driveId === drive?.id);
  const paused = status?.state === "paused";
  const device = claude.status.data?.device ?? "This computer";
  // D19: tasks and chats the person starts can run here with their own Claude Code or Codex (and chats with Antigravity).
  const macRuns = useMacRuns(workspace.id, me.user.id);

  const pause = () => {
    void bridge.pauseSync(!paused).catch((error) => toast.error(bridgeErrorMessage(error)));
  };

  return (
    <SettingsPage
      title="This computer"
      description={drive?.on ? `${device} · settings for the ${workspace.name} ${drive.mode === "folder" ? "folder" : "drive"}` : device}
    >
      <div className="-mt-3 flex flex-col gap-5">
        {drives.isPending ? (
          <Skeleton className="h-[250px] rounded-lg" />
        ) : !drive?.on && !platform.drives ? (
          // No drives here (Windows, Linux): the workspace becomes a folder, picked on its own page.
          <div className="flex items-center gap-3 rounded-lg border border-dashed border-border-focus px-4 py-3.5">
            <FinderFolder size={28} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-semibold">{workspace.name} isn’t on this computer yet</span>
              <span className="text-xs text-muted-foreground">Make it a workspace folder to see its files in {platform.fileManager} and work on them with your own agents.</span>
            </div>
            <Link {...(drive ? folderTarget(drive.id) : at.drives())} className={cn(buttonVariants())}>
              Set up a folder
            </Link>
          </div>
        ) : !drive?.on ? (
          <div className="flex items-center gap-3 rounded-lg border border-dashed border-border-focus px-4 py-3.5">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-semibold">{workspace.name} isn’t a drive on this computer</span>
              <span className="text-xs text-muted-foreground">Turn it on to see its files in Finder and work on them with Claude Code.</span>
            </div>
            <Button
              shortcut="mod+enter"
              onClick={() =>
                void bridge.setDrive(workspace.id, true, { userId: me.user.id }).catch((error) => toast.error(bridgeErrorMessage(error)))
              }
            >
              Turn on
            </Button>
          </div>
        ) : drive.mode === "folder" ? (
          <FolderCard
            drive={drive}
            line={syncLine(status)}
            paused={paused}
            onPause={pause}
            revealLabel={revealLabel(platform)}
            onReveal={() => drive.path && void bridge.revealInFinder(drive.path).catch((error) => toast.error(bridgeErrorMessage(error)))}
          />
        ) : (
          <SyncCard
            path={drive.path}
            displayPath={drive.displayPath}
            onThisMac={drive.onThisMac}
            total={drive.total}
            keepOnThisMac={drive.keepOnThisMac}
            kept={drive.kept}
            line={syncLine(status)}
            paused={paused}
            onPause={pause}
            onKeep={(path, keep) => void bridge.keepOnThisMac(path, keep).catch((error) => toast.error(bridgeErrorMessage(error)))}
          />
        )}

        {/* An app with the Agents card shows Claude Code there, one place per agent. */}
        {drive?.on && !desktopAgents() ? (
          <div className="flex items-center gap-3 rounded-lg border border-border px-4 py-3.5">
            <ClaudeCodeMark size={22} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-center gap-2 text-sm font-semibold">
                Claude Code
                {drive.claudeCode ? (
                  <span className="flex items-center gap-1.5 text-xs font-medium text-success">
                    <span aria-hidden className="size-[7px] rounded-full bg-success" />
                    {drive.mode === "folder" ? "Connected to this folder" : "Connected to this drive"}
                  </span>
                ) : (
                  <span className="text-xs font-normal text-muted-foreground">Not connected</span>
                )}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {drive.claudeCode
                  ? `Your own Claude Code, on your own plan · token made for this computer on ${shortDate(drive.claudeCode.connectedAt)}`
                  : claude.status.data?.installed
                    ? "Your own Claude Code, on your own plan, can work on this drive’s files and tasks."
                    : "Claude Code isn’t installed on this computer."}
              </span>
            </div>
            {drive.claudeCode ? (
              <>
                <Button variant="outline" size="sm" onClick={() => void claude.actions.reconnect(drive)}>
                  Reconnect
                </Button>
                <Button variant="destructive" size="sm" onClick={() => void claude.actions.disconnect(drive)}>
                  Remove
                </Button>
              </>
            ) : claude.status.data?.installed ? (
              <Button size="sm" onClick={() => claude.actions.connect(drive)}>
                Connect
              </Button>
            ) : (
              <Link {...at.claudeCode()} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
                Get Claude Code
              </Link>
            )}
          </div>
        ) : null}

        {drive?.on ? <AgentsCard workspaceId={workspace.id} userId={me.user.id} displayRoot={drive.displayPath} /> : null}

        {drive?.on && macRuns.data ? <MacRunsCard macRuns={macRuns.data} workspaceId={workspace.id} userId={me.user.id} device={device} /> : null}

        {/* D19 leaves out the plan's API key tip: with Run my tasks on this computer, the plan works directly. */}
        <RunsOtterfloStarts workspaceId={workspace.id} planTip={!(drive?.on && macRuns.data)} antigravity={platform.os === "macos"} />

        <div className="flex items-center gap-3 rounded-lg border border-border px-4 py-3.5">
          <HugeiconsIcon icon={ServerStack01Icon} strokeWidth={1.75} aria-hidden className="size-5 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-semibold">Run agents on this computer</span>
            <span className="text-xs text-muted-foreground">
              Turns this computer into a runner for {workspace.name}, shown in Settings › Runners. Uses the workspace’s keys, in sandboxes.
            </span>
          </div>
          <Tooltip>
            <TooltipTrigger render={<span className="inline-flex" />}>
              <Switch checked={false} onCheckedChange={() => void navigate(at.settings("runners/new"))} aria-label="Run agents on this computer" />
            </TooltipTrigger>
            <TooltipContent>Set it up in Settings › Runners</TooltipContent>
          </Tooltip>
        </div>
      </div>
      {claude.dialog}
    </SettingsPage>
  );
}

function SyncCard({
  path,
  displayPath,
  onThisMac,
  total,
  keepOnThisMac,
  kept,
  line,
  paused,
  onPause,
  onKeep,
}: {
  path: string | null;
  displayPath: string | null;
  onThisMac: number | null;
  total: number | null;
  keepOnThisMac: boolean;
  kept: string[];
  line: ReturnType<typeof syncLine>;
  paused: boolean;
  onPause: () => void;
  onKeep: (path: string, keep: boolean) => void;
}) {
  const tree = useTreeState();
  const teams = useTeamsByRoot();
  // Team folders in the teams' order, then My files (no team's: contracts/product-api.md, "My files").
  const rank = (id: string) => (teams.order.includes(id) ? teams.order.indexOf(id) : Number.MAX_SAFE_INTEGER);
  const roots = [...shareRoots(tree)].sort((a, b) => rank(a.id) - rank(b.id));
  const online = total !== null && onThisMac !== null ? Math.max(0, total - onThisMac) : null;
  const icon = line.tone === "warn" ? Alert02Icon : line.tone === "busy" ? ArrowReloadHorizontalIcon : CheckmarkCircle02Icon;
  return (
    <div className="flex flex-col overflow-clip rounded-lg border border-border">
      <div className="flex items-center gap-3 border-b border-border px-4 py-3">
        <HugeiconsIcon
          icon={icon}
          strokeWidth={2}
          aria-hidden
          className={cn("size-5 shrink-0", line.tone === "ok" && "text-success", line.tone === "warn" && "text-warning", line.tone !== "ok" && line.tone !== "warn" && "text-muted-foreground")}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-semibold">Sync · {line.text}</span>
          <span className="truncate text-xs text-muted-foreground">
            {formatBytes(onThisMac)} on this computer{online !== null ? ` · ${formatBytes(online)} online-only` : ""}
            {displayPath ? (
              <>
                {" · "}
                <span className="font-mono text-[11.5px]">{displayPath}</span>
              </>
            ) : null}
          </span>
        </div>
        <Button variant="outline" size="sm" shortcut="shift+mod+p" onClick={onPause}>
          <HugeiconsIcon icon={paused ? PlayIcon : PauseIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
          {paused ? "Resume syncing" : "Pause syncing"}
        </Button>
      </div>
      <div role="table" aria-label="Team folders">
        <div role="row" className="flex h-7 items-center border-b border-border bg-sidebar px-4 text-2xs font-medium text-muted-foreground">
          <span role="columnheader" className="flex-1">
            Team folders
          </span>
          <span role="columnheader" className="w-[110px] shrink-0">
            Keep on this Mac
          </span>
        </div>
        {roots.length === 0 ? (
          <div className="flex flex-col gap-1 p-2">
            <Skeleton className="h-7" />
            <Skeleton className="h-7" />
          </div>
        ) : (
          roots.map((root) => {
            const team = teams.byRoot.get(root.id);
            const folder = path ? `${path}/${root.name}` : null;
            const isKept = keepOnThisMac || (folder !== null && kept.includes(folder));
            return (
              <div role="row" key={root.id} className="flex h-[34px] items-center border-b border-border px-4 last:border-b-0">
                <span role="cell" className="flex min-w-0 flex-1 items-center gap-2.5">
                  <Tooltip>
                    <TooltipTrigger render={<span className="inline-flex" />}>
                      <Checkbox checked disabled aria-label={`${root.name} syncs to this computer`} />
                    </TooltipTrigger>
                    <TooltipContent>Every team folder syncs</TooltipContent>
                  </Tooltip>
                  {isMyFilesRoot(root) ? <MyFilesSquare /> : <TeamSquare color={team?.color} icon={teamIconFor(team)} size={16} />}
                  <span className="truncate text-sm">{root.name}</span>
                </span>
                <span role="cell" className="w-[110px] shrink-0">
                  <Switch
                    checked={isKept}
                    disabled={keepOnThisMac || folder === null}
                    onCheckedChange={(on) => folder && onKeep(folder, on)}
                    aria-label={`Keep ${root.name} on this Mac`}
                  />
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/**
 * D22b: the workspace folder's card, with the same header as its own page (D18b): the folder,
 * its sync line, Pause syncing and Show in (the computer's file manager); then a strip of its
 * team folders and repos that links to the tree on this computer.
 */
function FolderCard({
  drive,
  line,
  paused,
  onPause,
  revealLabel,
  onReveal,
}: {
  drive: DesktopDrive;
  line: ReturnType<typeof syncLine>;
  paused: boolean;
  onPause: () => void;
  /** "Show in Finder", "Show in File Explorer", "Show in Files". */
  revealLabel: string;
  onReveal: () => void;
}) {
  const status = useFolderStatus(drive);
  const teams = useTeamsByRoot();
  const strip = status.data ? folderStrip(status.data.rows) : null;
  const teamOf = (name: string) => [...teams.byRoot.values()].find((team) => team.name.toLowerCase() === name.toLowerCase());
  const icon = line.tone === "warn" ? Alert02Icon : line.tone === "busy" ? RepeatIcon : Tick02Icon;
  const bytes = status.data?.spaceUsed ?? drive.onThisMac;
  return (
    <div className="flex flex-col overflow-clip rounded-lg border border-border">
      <div className="flex items-center gap-3 py-3 pr-3 pl-4">
        <FinderFolder size={28} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-mono text-[13.5px] leading-5 font-medium">{drive.displayPath}</span>
          <span className="flex items-center gap-1.5">
            <HugeiconsIcon
              icon={icon}
              strokeWidth={2.25}
              aria-hidden
              className={cn("size-[13px] shrink-0", line.tone === "ok" ? "text-success" : line.tone === "warn" ? "text-warning" : line.tone === "busy" ? "text-primary" : "text-muted-foreground")}
            />
            <span className="truncate text-xs text-muted-foreground">
              Workspace folder · {line.text}
              {bytes !== null && bytes !== undefined ? ` · ${formatBytes(bytes)}` : ""}
            </span>
          </span>
        </div>
        <Button variant="outline" size="sm" shortcut="shift+mod+p" onClick={onPause}>
          <HugeiconsIcon icon={paused ? PlayIcon : PauseIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
          {paused ? "Resume syncing" : "Pause syncing"}
        </Button>
        <Button variant="outline" size="sm" onClick={onReveal}>
          <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} data-icon="inline-start" className="size-[13px]" />
          {revealLabel}
        </Button>
      </div>
      <div className="flex h-10 shrink-0 items-center gap-3.5 border-t border-border bg-sidebar px-4">
        {strip ? (
          <>
            <span className="flex items-center gap-1">
              {strip.teams.map((row) => {
                const team = teamOf(row.name);
                return <TeamSquare key={row.path} color={team?.color} icon={teamIconFor(team)} size={16} className={cn(row.state === "leftOut" && "opacity-45")} />;
              })}
            </span>
            <span className="text-xs text-muted-foreground">{strip.teamsText}</span>
            {strip.reposText ? (
              <>
                <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <HugeiconsIcon icon={GitBranchIcon} strokeWidth={2} aria-hidden className="size-3.5 text-primary" />
                  {strip.reposText}
                </span>
              </>
            ) : null}
          </>
        ) : (
          <Skeleton className="h-4 w-56" />
        )}
        <span className="grow" />
        <Link {...folderTarget(drive.id)} className="flex items-center gap-1 text-xs font-medium text-primary hover:underline">
          The tree on this computer
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2.25} aria-hidden className="size-3" />
        </Link>
      </div>
    </div>
  );
}

/** Runs Otterflo starts use the workspace's provider key, never the person's Claude Code, Codex or Antigravity (the Mac's only; D16, D19). */
function RunsOtterfloStarts({ workspaceId, planTip, antigravity }: { workspaceId: string; planTip: boolean; antigravity: boolean }) {
  const providers = useQuery(modelProvidersQuery(workspaceId));
  const anthropic = providers.data?.find((provider) => provider.provider === "anthropic" && !provider.included);
  return (
    <div className="flex flex-col overflow-clip rounded-lg border border-border">
      <div className="flex items-start gap-3 border-b border-border px-4 py-3">
        <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-5 shrink-0 text-agent" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-semibold">Runs Otterflo starts</span>
          <span className="text-xs text-muted-foreground">
            Routines, teammates’ requests and anything sent to Otterflo cloud use the workspace’s API key, never your{" "}
            {antigravity ? "Claude Code, Codex or Antigravity" : "Claude Code or Codex"}.
          </span>
        </div>
      </div>
      <div className={cn("flex items-center gap-3 px-4 py-2.5", planTip && "border-b border-border")}>
        <ProviderLogo provider="anthropic" size={18} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-medium">Anthropic API key</span>
          <span className="truncate text-xs text-muted-foreground">
            {anthropic ? `${anthropic.label}${anthropic.addedBy ? ` · added by ${anthropic.addedBy.name}` : ""} · Settings › Models` : "None yet · Settings › Models"}
          </span>
        </div>
        <Link {...at.settings("models")} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
          {anthropic ? "Change" : "Add"}
        </Link>
      </div>
      {planTip ? (
        <div className="flex items-center gap-3 bg-tint px-4 py-2.5 text-xs text-tint-foreground">
          <HugeiconsIcon icon={Idea01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          <span className="flex-1">On a Max, Ultra or Team plan? Its monthly API credits work through an API key from the Claude Console organization linked to that plan.</span>
          <a href={PLAN_API_KEY_URL} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 font-medium text-link hover:underline">
            How to get it
            <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
          </a>
        </div>
      ) : null}
    </div>
  );
}
