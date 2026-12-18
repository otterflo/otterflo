import { Fragment, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowReloadHorizontalIcon,
  CloudIcon,
  Delete02Icon,
  FolderCodeIcon,
  FolderGitIcon,
  FolderOpenIcon,
  HugeiconsIcon,
  InformationCircleIcon,
  LaptopIcon,
  MoreHorizontalIcon,
  Unlink03Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { SettingsPage } from "@/features/settings/settings-page";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { accountInitials, afterSignOut, staysSignedIn } from "./accounts";
import { bridgeErrorMessage, desktopFolders, type DesktopAccount, type DesktopDrive, type DriveSyncStatus, type FolderRow } from "./bridge";
import { driveRepos, folderTarget, notHereLine, reposNotHere, reposStay } from "./folder";
import { Ring, RowStatus } from "./folder-page";
import { useClaudeCodeActions } from "./claude-code-actions";
import { drivesByAccount, formatBytes, spaceShares } from "./format";
import { revealLabel, signOutLine } from "./platform";
import { useBridge, useDesktopAccounts, useDesktopDrives, useDesktopPlatform, useSyncStatus } from "./queries";
import { addAccount as addAccountInBrowser } from "./sign-in";
import { StopSyncingDialog } from "./stop-syncing-dialog";
import { markSwitching } from "./switching";

/** Each drive's color in the space bar (D17): indigo, teal, gray, then the team colors. */
const SHARE_COLORS = ["bg-primary", "bg-[#0E7490]", "bg-muted-foreground", "bg-[#D81FB0]", "bg-[#FF7A30]", "bg-success"];

/**
 * Settings › This computer › Drives (D17): every signed-in account and its workspaces, each a
 * drive in Finder, a workspace folder or neither, how much of it is on this computer, and its
 * Claude Code connection. Where a workspace can't be a drive (Windows, Linux) the page is
 * Folders, and turning a workspace on picks its folder.
 */
export function DrivesPage() {
  const bridge = useBridge();
  const { me } = useActiveWorkspace();
  const accounts = useDesktopAccounts();
  const drives = useDesktopDrives();
  const sync = useSyncStatus();
  const claude = useClaudeCodeActions();
  const [working, setWorking] = useState<string | null>(null);
  const [removing, setRemoving] = useState<DesktopDrive | null>(null);
  const [stopping, setStopping] = useState<DesktopDrive | null>(null);
  const [signingOut, setSigningOut] = useState<DesktopAccount | null>(null);
  const navigate = useNavigate();
  const folders = desktopFolders(bridge);
  const platform = useDesktopPlatform();

  async function act(id: string, action: () => Promise<void>) {
    setWorking(id);
    try {
      await action();
    } catch (error) {
      toast.error(bridgeErrorMessage(error));
    } finally {
      setWorking(null);
    }
  }

  const setDrive = (drive: DesktopDrive, on: boolean) => {
    // A workspace folder (D18b) stops syncing; its files stay.
    if (!on && drive.mode === "folder") {
      setStopping(drive);
      return;
    }
    // No drives here: turning a workspace on picks its folder (D18a).
    if (on && !platform.drives) {
      void navigate(folderTarget(drive.id));
      return;
    }
    const pending = sync.data?.find((status) => status.driveId === drive.id)?.pending ?? 0;
    const repos = driveRepos(sync.data, drive.id)?.length ?? 0;
    // Turning a drive off removes its files from this computer: ask when something hasn't uploaded, or repos' clones stay.
    if (!on && (pending > 0 || drive.claudeCode || repos > 0)) {
      setRemoving(drive);
      return;
    }
    void act(drive.id, () => bridge.setDrive(drive.workspace.id, on, { userId: drive.userId }));
  };

  const addAccount = () => void addAccountInBrowser(bridge, { announce: true });

  const list = drives.data ?? [];
  const groups = drivesByAccount(list);
  const accountOf = (userId: string) => accounts.data?.find((account) => account.userId === userId);
  // The drive's clones stay when it goes (contracts/desktop.md, "Repo folders on a drive").
  const reposLine = removing ? reposStay(driveRepos(sync.data, removing.id)?.length ?? 0) : null;

  return (
    <SettingsPage
      title={platform.drives ? "Drives" : "Folders"}
      description={
        platform.drives ? "Each workspace can be a drive in Finder, from any account signed in here." : "Each workspace can be a folder on this computer, from any account signed in here."
      }
      action={
        <Button shortcut="shift+mod+a" onClick={addAccount}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
          Add an account
        </Button>
      }
    >
      <div className="-mt-3 flex flex-col gap-5">
        {drives.isPending ? <Skeleton className="h-[88px] rounded-lg" /> : <SpaceCard drives={list} online={platform.drives} />}
        {drives.isPending ? (
          <Skeleton className="h-[222px] rounded-lg" />
        ) : (
          groups.map((group, index) => {
            const account = accountOf(group.userId);
            return (
              <AccountCard
                key={group.userId}
                account={account}
                email={group.email}
                index={index}
                current={group.userId === me.user.id}
                drives={group.drives}
                sync={sync.data}
                working={working}
                onSignOut={() => account && setSigningOut(account)}
                onSetDrive={setDrive}
                onKeep={(drive, keep) => drive.path && void act(drive.id, () => bridge.keepOnThisMac(drive.path!, keep))}
                onReveal={(drive) => drive.path && void act(drive.id, () => bridge.revealInFinder(drive.path!))}
                revealLabel={revealLabel(platform)}
                canDrive={platform.drives}
                onConnect={(drive) => claude.actions.connect(drive)}
                onDisconnect={(drive) => void claude.actions.disconnect(drive)}
                onFolder={folders ? (drive) => void navigate(folderTarget(drive.id)) : null}
                connectDisabled={!claude.status.data?.installed}
                onRetryRepo={(drive, row) =>
                  folders && void act(repoKey(drive, row), () => folders.cloneRepo(drive.workspace.id, row.path, { userId: drive.userId }))
                }
                onRevealRepo={(drive, row) => row.localPath && void act(repoKey(drive, row), () => bridge.revealInFinder(row.localPath!))}
              />
            );
          })
        )}
        <p className="flex items-start gap-2.5 pl-0.5 text-xs leading-[18px] text-muted-foreground">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          {signOutLine(platform)} Changes not yet uploaded finish first. Other accounts stay signed in.
        </p>
      </div>
      {claude.dialog}
      <AlertDialog open={removing !== null} onOpenChange={(open) => (open ? undefined : setRemoving(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name} from Finder?</AlertDialogTitle>
            <AlertDialogDescription>
              Its files leave this computer; nothing changes in Otterflo.
              {removing?.claudeCode ? " Claude Code loses its connection to it, and its key is deleted." : ""}
              {(sync.data?.find((status) => status.driveId === removing?.id)?.pending ?? 0) > 0
                ? " Some changes haven’t uploaded yet: they upload first."
                : ""}
              {reposLine ? ` ${reposLine}` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              shortcut="mod+enter"
              onClick={() => {
                const drive = removing;
                setRemoving(null);
                if (drive) void act(drive.id, () => bridge.setDrive(drive.workspace.id, false, { userId: drive.userId }));
              }}
            >
              Remove drive
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <StopSyncingDialog
        drive={stopping}
        onCancel={() => setStopping(null)}
        onStop={(drive) => {
          setStopping(null);
          if (folders) void act(drive.id, () => folders.setFolder(drive.workspace.id, null, { userId: drive.userId }));
        }}
      />
      <AlertDialog open={signingOut !== null} onOpenChange={(open) => (open ? undefined : setSigningOut(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out of {signingOut?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              {signOutLine(platform, "its")}{" "}
              {signingOut && accounts.data ? (staysSignedIn(accounts.data, signingOut.userId) ?? "") : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              shortcut="mod+enter"
              onClick={() => {
                const account = signingOut;
                setSigningOut(null);
                if (!account) return;
                void act(account.userId, async () => {
                  const all = accounts.data ?? [];
                  const wasThisWindow = account.userId === me.user.id;
                  if (wasThisWindow) markSwitching();
                  await bridge.signOut(account.userId);
                  if (wasThisWindow) window.location.assign(afterSignOut(all, account.userId));
                });
              }}
            >
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsPage>
  );
}

/** How much is on this computer, each drive's share, and what stays online (D17's first card). `online`: drives can be online-only. */
function SpaceCard({ drives, online }: { drives: readonly DesktopDrive[]; online: boolean }) {
  const { onThisMac, total, parts } = spaceShares(drives);
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border px-4 py-3.5">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-sm font-semibold">{onThisMac > 0 ? `${formatBytes(onThisMac)} on this computer` : "Nothing on this computer yet"}</span>
        {total > 0 && online ? <span className="text-xs text-muted-foreground">of {formatBytes(total)} in your drives · the rest is online-only</span> : null}
      </div>
      <div aria-hidden className="flex h-2 overflow-hidden rounded-full bg-muted">
        {parts.map((part, index) => (
          <span
            key={part.drive.id}
            className={cn("h-full", SHARE_COLORS[index % SHARE_COLORS.length])}
            style={{ width: `${total > 0 ? (part.bytes / total) * 100 : 0}%` }}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {parts.map((part, index) => (
          <li key={part.drive.id} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-2 rounded-[2px]", SHARE_COLORS[index % SHARE_COLORS.length])} />
            {part.drive.name} {formatBytes(part.bytes)}
          </li>
        ))}
        {parts.length === 0 && online ? <li>Files download when you open them.</li> : null}
      </ul>
    </div>
  );
}

const ACCOUNT_TINTS = ["bg-tint text-tint-foreground", "bg-success/15 text-success", "bg-agent-tint text-agent-foreground", "bg-muted text-muted-foreground"];

/** One signed-in account and its workspaces: each drive's row, and under a drive its repos not on this computer yet. */
export function AccountCard({
  account,
  email,
  index,
  current,
  drives,
  sync,
  working,
  connectDisabled,
  onSignOut,
  onSetDrive,
  onKeep,
  onReveal,
  revealLabel,
  canDrive,
  onConnect,
  onDisconnect,
  onFolder,
  onRetryRepo,
  onRevealRepo,
}: {
  account: DesktopAccount | undefined;
  email: string;
  index: number;
  current: boolean;
  drives: DesktopDrive[];
  sync: DriveSyncStatus[] | undefined;
  working: string | null;
  connectDisabled: boolean;
  onSignOut: () => void;
  onSetDrive: (drive: DesktopDrive, on: boolean) => void;
  onKeep: (drive: DesktopDrive, keep: boolean) => void;
  onReveal: (drive: DesktopDrive) => void;
  revealLabel: string;
  /** A workspace can be a drive here (macOS); elsewhere only a folder. */
  canDrive: boolean;
  onConnect: (drive: DesktopDrive) => void;
  onDisconnect: (drive: DesktopDrive) => void;
  /** Opens the workspace's page on this computer (D18a, D18b); null when this app has no workspace folders. */
  onFolder: ((drive: DesktopDrive) => void) | null;
  /** A drive's repo not on this computer: Try again, and Show in Finder (what's in the way, for a blocked one). */
  onRetryRepo: (drive: DesktopDrive, row: FolderRow) => void;
  onRevealRepo: (drive: DesktopDrive, row: FolderRow) => void;
}) {
  const facts = [account?.name, `${drives.length} ${drives.length === 1 ? "workspace" : "workspaces"}`, current ? "this window’s account" : null].filter(Boolean);
  return (
    <section aria-label={email} className="flex flex-col overflow-clip rounded-lg border border-border">
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border bg-sidebar pr-3 pl-4">
        <span
          aria-hidden
          className={cn("inline-flex size-[26px] shrink-0 items-center justify-center rounded-full text-2xs font-bold", ACCOUNT_TINTS[index % ACCOUNT_TINTS.length])}
        >
          {accountInitials(account ?? { name: "", email })}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">{email}</span>
          <span className="truncate text-xs text-muted-foreground">{facts.join(" · ")}</span>
        </div>
        {account?.needsSignIn ? <span className="text-xs text-warning">Signed out: add it again</span> : null}
        <Button variant="outline" size="sm" onClick={onSignOut} disabled={!account || working === account.userId}>
          Sign out
        </Button>
      </header>
      <div role="table" aria-label={`${email}’s workspaces`}>
        <div role="row" className="flex h-7 items-center border-b border-border pr-3 pl-4 text-2xs font-medium text-muted-foreground">
          <span role="columnheader" className="flex-1">
            Workspace
          </span>
          <span role="columnheader" className="w-16 shrink-0">
            Sync
          </span>
          <span role="columnheader" className="w-[196px] shrink-0">
            Files
          </span>
          <span role="columnheader" className="w-[84px] shrink-0">
            On this computer
          </span>
          <span role="columnheader" className="w-[150px] shrink-0">
            Claude Code
          </span>
        </div>
        {drives.map((drive) => (
          <Fragment key={drive.id}>
            <DriveRow
              drive={drive}
              sync={sync?.find((status) => status.driveId === drive.id)}
              working={working === drive.id}
              connectDisabled={connectDisabled}
              onSetDrive={(on) => onSetDrive(drive, on)}
              onKeep={(keep) => onKeep(drive, keep)}
              onReveal={() => onReveal(drive)}
              revealLabel={revealLabel}
              canDrive={canDrive}
              onConnect={() => onConnect(drive)}
              onDisconnect={() => onDisconnect(drive)}
              onFolder={onFolder ? () => onFolder(drive) : null}
            />
            {drive.on && drive.mode !== "folder" ? (
              <ReposNotHere
                rows={reposNotHere(driveRepos(sync, drive.id))}
                now={Date.now()}
                working={working?.startsWith(`${drive.id}:`) ? working.slice(drive.id.length + 1) : null}
                onRetry={(row) => onRetryRepo(drive, row)}
                onReveal={(row) => onRevealRepo(drive, row)}
                revealLabel={revealLabel}
              />
            ) : null}
          </Fragment>
        ))}
      </div>
    </section>
  );
}

function DriveRow({
  drive,
  sync,
  working,
  connectDisabled,
  onSetDrive,
  onKeep,
  onReveal,
  revealLabel,
  canDrive,
  onConnect,
  onDisconnect,
  onFolder,
}: {
  drive: DesktopDrive;
  sync: DriveSyncStatus | undefined;
  working: boolean;
  connectDisabled: boolean;
  onSetDrive: (on: boolean) => void;
  onKeep: (keep: boolean) => void;
  onReveal: () => void;
  revealLabel: string;
  canDrive: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onFolder: (() => void) | null;
}) {
  const folder = drive.mode === "folder" || !canDrive;
  const renamed = drive.on && !folder && drive.name !== drive.workspace.name;
  const busy = sync && (sync.state === "syncing" || sync.pending > 0);
  return (
    <div role="row" className="flex h-12 shrink-0 items-center border-b border-border pr-3 pl-4 last:border-b-0">
      <span role="cell" className="flex min-w-0 flex-1 items-center gap-2.5">
        <WorkspaceAvatar name={drive.workspace.name} logo={drive.workspace.logo} color={drive.workspace.color} size={20} className="size-[22px] rounded-sm" />
        <span className="flex min-w-0 flex-col">
          <span className="flex items-center gap-1.5 truncate text-sm font-medium">
            {drive.workspace.name}
            {busy ? (
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={2} aria-label="Syncing" className="size-[13px] text-primary" />
                </TooltipTrigger>
                <TooltipContent>Syncing</TooltipContent>
              </Tooltip>
            ) : null}
          </span>
          {folder && drive.on ? (
            <span className="truncate text-2xs text-muted-foreground">Workspace folder · syncs both ways</span>
          ) : renamed ? (
            <span className="truncate text-2xs text-muted-foreground">In Finder as “{drive.name}”</span>
          ) : null}
        </span>
      </span>
      <span role="cell" className="flex w-16 shrink-0 items-center">
        {working ? (
          <Spinner className="size-3.5 text-muted-foreground" aria-label="Working" />
        ) : (
          <Switch
            checked={drive.on}
            onCheckedChange={(on) => onSetDrive(on)}
            aria-label={folder ? `${drive.workspace.name} as a workspace folder` : `${drive.workspace.name} as a drive in Finder`}
          />
        )}
      </span>
      <span role="cell" className="flex w-[196px] shrink-0">
        {drive.mode === "folder" && onFolder ? (
          <Link {...folderTarget(drive.id)} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "max-w-full font-normal")}>
            <HugeiconsIcon icon={FolderCodeIcon} strokeWidth={1.75} className="size-[13px] text-muted-foreground" />
            <span className="truncate">{drive.displayPath}</span>
          </Link>
        ) : drive.on ? (
          <FilesMenu drive={drive} onKeep={onKeep} />
        ) : (
          <span className="text-xs text-muted-foreground">Not on this computer</span>
        )}
      </span>
      <span role="cell" className={cn("w-[84px] shrink-0 text-xs", drive.on ? "text-foreground" : "text-muted-foreground")}>
        {drive.on ? formatBytes(drive.onThisMac) : "—"}
      </span>
      <span role="cell" className="flex w-[150px] shrink-0 items-center justify-between">
        {!drive.on ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : drive.claudeCode ? (
          <span className="flex items-center gap-1.5 text-xs font-medium text-success">
            <span aria-hidden className="size-[7px] rounded-full bg-success" />
            Connected
          </span>
        ) : (
          <Button variant="outline" size="sm" disabled={connectDisabled} onClick={onConnect} title={connectDisabled ? "Claude Code isn’t installed on this computer" : undefined}>
            Connect
          </Button>
        )}
        {drive.on || onFolder ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${drive.workspace.name}`} />}>
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[250px] *:whitespace-nowrap">
              {onFolder ? (
                <DropdownMenuItem onClick={onFolder}>
                  <HugeiconsIcon icon={FolderCodeIcon} strokeWidth={1.5} />
                  {drive.mode === "folder" ? "Workspace folder" : "Use a workspace folder…"}
                </DropdownMenuItem>
              ) : null}
              {drive.on ? (
                <DropdownMenuItem onClick={onReveal}>
                  <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.5} />
                  {revealLabel}
                </DropdownMenuItem>
              ) : null}
              {drive.claudeCode ? (
                <DropdownMenuItem variant="destructive" onClick={onDisconnect}>
                  <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
                  Remove Claude Code connection
                </DropdownMenuItem>
              ) : null}
              {drive.on ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => onSetDrive(false)}>
                    <HugeiconsIcon icon={folder ? Unlink03Icon : Delete02Icon} strokeWidth={1.5} />
                    {folder ? "Stop syncing this folder" : "Remove from Finder"}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </span>
    </div>
  );
}

/** What `working` holds while a drive's repo is acted on. */
const repoKey = (drive: DesktopDrive, row: FolderRow) => `${drive.id}:${row.path}`;

/**
 * Under a drive, its repos that aren't on this computer yet (contracts/desktop.md, "Repo folders on
 * a drive"), as D18b's repo rows with a line under each saying why: cloning with its bar, waiting,
 * failed with git's line and its next try on its own, blocked with what's in the way, or cloned
 * and not in the drive yet. Try again goes at once. Nothing shows once every repo is here.
 */
export function ReposNotHere({
  rows,
  now,
  working,
  onRetry,
  onReveal,
  revealLabel = "Show in Finder",
}: {
  rows: readonly FolderRow[];
  /** Milliseconds since 1970, for the next try. */
  now: number;
  /** The path of the repo being acted on. */
  working: string | null;
  onRetry: (row: FolderRow) => void;
  onReveal: (row: FolderRow) => void;
  revealLabel?: string;
}) {
  return (
    <>
      {rows.map((row) => {
        const line = notHereLine(row, now);
        // The state's own words on the right; the whole sentence is the line under the name.
        const unlinked = line !== null && !["failed", "blocked"].includes(row.state);
        return (
          <div
            key={row.path}
            role="row"
            aria-label={`${row.name}, not on this computer yet`}
            className="flex min-h-[38px] shrink-0 items-center gap-3 border-b border-border bg-[#FBFAFF] py-1.5 pr-3 pl-12 last:border-b-0 dark:bg-tint/40"
          >
            <span role="cell" className="flex min-w-0 grow items-center gap-2">
              <HugeiconsIcon icon={FolderGitIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0" />
              <span className="flex min-w-0 flex-col">
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate text-sm font-medium">{row.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{row.path}</span>
                </span>
                {line ? <span className="text-xs text-muted-foreground">{line}</span> : null}
              </span>
            </span>
            {/* A fixed lane: the state's words, then Show in Finder, then Try again at its end, at the same place in every row. */}
            <span role="cell" className={cn("flex w-[252px] shrink-0 items-center", row.state === "cloning" ? "gap-2" : "gap-1.5")}>
              {unlinked ? (
                <>
                  <Ring spinning={false} />
                  <span className="text-xs text-muted-foreground">Not in the drive yet</span>
                </>
              ) : (
                <RowStatus
                  row={row.state === "failed" ? { ...row, message: null } : row}
                  busy={working === row.path}
                  onPull={() => undefined}
                  onRetry={() => onRetry(row)}
                  onReveal={row.localPath ? () => onReveal(row) : null}
                  revealLabel={revealLabel}
                  onAdd={() => undefined}
                  onCancelLeaving={() => undefined}
                  fit
                />
              )}
            </span>
          </div>
        );
      })}
    </>
  );
}

/** "Online-only · 2 kept" or "Keep on this Mac", for the whole drive. */
function FilesMenu({ drive, onKeep }: { drive: DesktopDrive; onKeep: (keep: boolean) => void }) {
  const label = drive.keepOnThisMac ? "Keep on this Mac" : drive.kept.length > 0 ? `Online-only · ${drive.kept.length} kept` : "Online-only";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="outline" size="sm" className="font-normal">
            <HugeiconsIcon icon={drive.keepOnThisMac ? LaptopIcon : CloudIcon} strokeWidth={1.75} className="size-[13px] text-muted-foreground" />
            {label}
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" className="size-2.5 text-muted-foreground" />
          </Button>
        }
      />
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuRadioGroup value={drive.keepOnThisMac ? "keep" : "online"} onValueChange={(value) => onKeep(value === "keep")}>
          <DropdownMenuRadioItem value="online">
            <HugeiconsIcon icon={CloudIcon} strokeWidth={1.5} />
            Online-only until opened
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="keep">
            <HugeiconsIcon icon={LaptopIcon} strokeWidth={1.5} />
            Keep on this Mac
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {drive.kept.length > 0 && !drive.keepOnThisMac ? (
          <p className="px-2 pt-1 pb-1.5 text-2xs text-muted-foreground">
            {drive.kept.length} {drive.kept.length === 1 ? "folder is" : "folders are"} kept on this Mac. Change folders in Finder.
          </p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
