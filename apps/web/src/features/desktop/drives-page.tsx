import { Fragment, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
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
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tag } from "@otterflo/ui/components/tag";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowReloadHorizontalIcon,
  CloudIcon,
  Delete02Icon,
  FolderCodeIcon,
  FolderOpenIcon,
  HugeiconsIcon,
  InformationCircleIcon,
  LaptopIcon,
  Unlink03Icon,
} from "@otterflo/ui/lib/icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { FolderIcon } from "@/features/files/file-icon";
import { RepoFolderIcon } from "@/features/github/github-bits";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { CardHead, CardHeadSkeleton, LoadError, PageNote, RowMenuButton, SettingsCard, SettingsPage } from "@/features/settings/settings-page";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { accountInitials, afterSignOut, staysSignedIn } from "./accounts";
import { bridgeErrorMessage, desktopFolders, type DesktopAccount, type DesktopDrive, type DriveSyncStatus, type FolderRow } from "./bridge";
import { driveRepos, folderTarget, notHereLine, reposNotHere, reposStay } from "./folder";
import { Ring, RowStatus } from "./folder-page";
import { ClaudeCodeMark, useClaudeCodeActions } from "./claude-code-actions";
import { drivesByAccount, formatBytes, spaceShares } from "./format";
import { revealLabel, signOutLine } from "./platform";
import { useBridge, useDesktopAccounts, useDesktopDrives, useDesktopPlatform, useKeepOnThisMac, useSyncStatus } from "./queries";
import { addAccount as addAccountInBrowser } from "./sign-in";
import { StopSyncingDialog } from "./stop-syncing-dialog";
import { markSwitching } from "./switching";

/** Each drive's color in the space bar (D17): the main color, then ones that are told apart in light and in dark. */
const SHARE_COLORS = ["bg-primary", "bg-link", "bg-muted-foreground", "bg-chart-2", "bg-important", "bg-success"];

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
  const keepOnThisMac = useKeepOnThisMac();
  const [working, setWorking] = useState<string | null>(null);
  /** What the switches going on or off were asked for, until the app has done it. */
  const [asked, setAsked] = useState<Readonly<Record<string, boolean>>>({});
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

  async function turn(drive: DesktopDrive, on: boolean, action: () => Promise<void>) {
    setAsked((all) => ({ ...all, [drive.id]: on }));
    try {
      await action();
      await drives.refetch();
    } catch (error) {
      toast.error(bridgeErrorMessage(error));
    } finally {
      setAsked(({ [drive.id]: _done, ...rest }) => rest);
    }
  }

  const setDrive = (drive: DesktopDrive, on: boolean) => {
    if (drive.id in asked) return;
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
    void turn(drive, on, () => bridge.setDrive(drive.workspace.id, on, { userId: drive.userId }));
  };

  const addAccount = () => void addAccountInBrowser(bridge, { announce: true });

  const list = drives.data ?? [];
  const groups = drivesByAccount(list);
  const accountOf = (userId: string) => accounts.data?.find((account) => account.userId === userId);
  // The drive's clones stay when it goes (contracts/desktop.md, "Repo folders on a drive").
  const reposLine = removing ? reposStay(driveRepos(sync.data, removing.id)?.length ?? 0) : null;
  const stays = signingOut && accounts.data ? staysSignedIn(accounts.data, signingOut.userId) : null;

  return (
    <SettingsPage
      title={platform.drives ? "Drives" : "Folders"}
      description={
        platform.drives ? "Each workspace can be a drive in Finder, from any account signed in here." : "Each workspace can be a folder on this computer, from any account signed in here."
      }
      action={
        <Button size="page" shortcut="shift+mod+a" onClick={addAccount}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
          Add an account
        </Button>
      }
    >
      {drives.isPending ? (
        <>
          <CardHeadSkeleton />
          <CardHeadSkeleton />
        </>
      ) : drives.isError ? (
        <LoadError error={new Error(bridgeErrorMessage(drives.error))} onRetry={() => void drives.refetch()} />
      ) : (
        <>
          <SpaceCard drives={list} online={platform.drives} />
          {groups.map((group) => {
            const account = accountOf(group.userId);
            return (
              <AccountCard
                key={group.userId}
                account={account}
                email={group.email}
                current={group.userId === me.user.id}
                drives={group.drives}
                sync={sync.data}
                working={working}
                asked={asked}
                onSignOut={() => account && setSigningOut(account)}
                onSetDrive={setDrive}
                onKeep={(drive, keep) =>
                  drive.path && void keepOnThisMac.mutateAsync({ drive, path: drive.path, keep }).catch((error: unknown) => toast.error(bridgeErrorMessage(error)))
                }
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
          })}
        </>
      )}
      <PageNote icon={InformationCircleIcon}>{signOutLine(platform)} Changes not yet uploaded finish first. Other accounts stay signed in.</PageNote>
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
                if (drive) void turn(drive, false, () => bridge.setDrive(drive.workspace.id, false, { userId: drive.userId }));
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
          if (folders) void turn(drive, false, () => folders.setFolder(drive.workspace.id, null, { userId: drive.userId }));
        }}
      />
      <AlertDialog open={signingOut !== null} onOpenChange={(open) => (open ? undefined : setSigningOut(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out of {signingOut?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              {signOutLine(platform, "its")}
              {stays ? ` ${stays}.` : ""}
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
  const title = onThisMac > 0 ? `${formatBytes(onThisMac)} on this computer` : "Nothing on this computer yet";
  return (
    <section aria-label={title}>
      <SettingsCard className="gap-2.5 px-5 py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
          <h2 className="text-[15px] leading-[22px] font-semibold text-foreground">{title}</h2>
          {total > 0 && online ? <span className="text-xs text-muted-foreground">of {formatBytes(total)} in your drives · the rest is online-only</span> : null}
        </div>
        <div aria-hidden className="flex h-2 gap-px overflow-hidden rounded-full bg-meter-track">
          {parts.map((part, index) => (
            <span
              key={part.drive.id}
              className={cn("h-full forced-color-adjust-none", SHARE_COLORS[index % SHARE_COLORS.length])}
              style={{ width: `${total > 0 ? (part.bytes / total) * 100 : 0}%` }}
            />
          ))}
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {parts.map((part, index) => (
            <li key={part.drive.id} className="flex min-w-0 items-baseline gap-1.5">
              <span aria-hidden className={cn("size-2 shrink-0 rounded-[2px] forced-color-adjust-none", SHARE_COLORS[index % SHARE_COLORS.length])} />
              <span className="min-w-0 wrap-anywhere">
                {part.drive.name} {formatBytes(part.bytes)}
              </span>
            </li>
          ))}
          {parts.length === 0 && online ? <li>Files download when you open them.</li> : null}
        </ul>
      </SettingsCard>
    </section>
  );
}

/**
 * The columns of an account's workspaces. In a page under 880px, where they would leave the name no
 * room, a row keeps the name, the switch and the menu, and what the other columns say goes to a line
 * under them (`ROW_MORE`).
 */
const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_44px_196px_104px_92px_24px] items-center gap-x-4 border-t border-border px-5 @max-[880px]/page:grid-cols-[minmax(0,1fr)_38px_24px]";
const ROW_MORE =
  "contents @max-[880px]/page:col-span-full @max-[880px]/page:row-start-2 @max-[880px]/page:flex @max-[880px]/page:flex-wrap @max-[880px]/page:items-center @max-[880px]/page:gap-x-3 @max-[880px]/page:gap-y-1.5 @max-[880px]/page:pl-8.5";
/** Words only that line needs, where no column's name says them. */
const NARROW = "hidden @max-[880px]/page:inline";

/** One signed-in account and its workspaces: each drive's row, and under a drive its repos not on this computer yet. */
export function AccountCard({
  account,
  email,
  current,
  drives,
  sync,
  working,
  asked = {},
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
  current: boolean;
  drives: DesktopDrive[];
  sync: DriveSyncStatus[] | undefined;
  working: string | null;
  /** What a switch was just asked for, by drive, while the app does it. */
  asked?: Readonly<Record<string, boolean>>;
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
    <section aria-label={email}>
      <SettingsCard>
        <CardHead
          mark={
            <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-face text-xs font-semibold text-face-foreground">
              {accountInitials(account ?? { name: "", email })}
            </span>
          }
          title={email}
          status={account?.needsSignIn ? <Tag tone="amber">Signed out: add it again</Tag> : null}
          line={facts.join(" · ")}
          action={
            <Button variant="outline" onClick={onSignOut} loading={account !== undefined && working === account.userId} disabled={!account}>
              Sign out
            </Button>
          }
        />
        <div role="table" aria-label={`${email}’s workspaces`}>
          <div role="row" className={cn(ROW_GRID, "h-9 text-xs text-muted-foreground @max-[880px]/page:hidden")}>
            <span role="columnheader">Workspace</span>
            <span role="columnheader">Sync</span>
            <span role="columnheader">Files</span>
            <span role="columnheader" className="whitespace-nowrap">
              On this computer
            </span>
            <span role="columnheader">Claude Code</span>
            <span role="columnheader" className="sr-only">
              More
            </span>
          </div>
          {drives.map((drive) => (
            <Fragment key={drive.id}>
              <DriveRow
                drive={drive}
                sync={sync?.find((status) => status.driveId === drive.id)}
                asked={asked[drive.id]}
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
      </SettingsCard>
    </section>
  );
}

function DriveRow({
  drive,
  sync,
  asked,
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
  /** What its switch was just asked for, while the app does it. */
  asked: boolean | undefined;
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
  const working = asked !== undefined;
  const busy = sync && (sync.state === "syncing" || sync.pending > 0);
  return (
    <div role="row" onPointerEnter={showCutText} className={cn(ROW_GRID, "min-h-14 gap-y-1.5 py-2")}>
      <span role="cell" className="flex min-w-0 items-center gap-2.5">
        <WorkspaceAvatar name={drive.workspace.name} logo={drive.workspace.logo} color={drive.workspace.color} size={24} />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span {...CUT} className="truncate text-sm font-medium">
              {drive.workspace.name}
            </span>
            {working ? (
              <Spinner variant="current" className="size-3.5 text-muted-foreground" aria-label="Working" />
            ) : busy ? (
              <Tooltip>
                <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
                  <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={2} aria-label="Syncing" className="size-[13px] text-link" />
                </TooltipTrigger>
                <TooltipContent>Syncing</TooltipContent>
              </Tooltip>
            ) : null}
          </span>
          {folder && drive.on ? (
            <span className="truncate text-xs text-muted-foreground">Workspace folder · syncs both ways</span>
          ) : renamed ? (
            <span {...CUT} className="truncate text-xs text-muted-foreground">
              In Finder as “{drive.name}”
            </span>
          ) : null}
        </span>
      </span>
      <span role="cell" className="flex">
        <Switch
          checked={asked ?? drive.on}
          aria-busy={working || undefined}
          onCheckedChange={(on) => onSetDrive(on)}
          aria-label={folder ? `${drive.workspace.name} as a workspace folder` : `${drive.workspace.name} as a drive in Finder`}
        />
      </span>
      <span role="presentation" className={ROW_MORE}>
        <span role="cell" className="flex min-w-0">
          {drive.mode === "folder" && onFolder ? (
            <Link {...folderTarget(drive.id)} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "max-w-full min-w-0 font-normal")}>
              <FolderIcon className="size-3.5" />
              <span {...CUT} className="truncate">
                {drive.displayPath}
              </span>
            </Link>
          ) : drive.on ? (
            <FilesMenu drive={drive} onKeep={onKeep} />
          ) : (
            <span className="text-xs text-muted-foreground">Not on this computer</span>
          )}
        </span>
        <span role="cell" className={cn("text-xs", drive.on ? "text-foreground" : "text-muted-foreground @max-[880px]/page:hidden")}>
          {drive.on ? formatBytes(drive.onThisMac) : "—"}
          {drive.on ? <span className={NARROW}> on this computer</span> : null}
        </span>
        <span role="cell" className={cn("flex items-center gap-1.5", !drive.on && "@max-[880px]/page:hidden")}>
          {!drive.on ? (
            <span className="text-xs text-muted-foreground">—</span>
          ) : drive.claudeCode ? (
            <>
              <ClaudeCodeMark size={16} className={NARROW} />
              <Tag tone="green">Connected</Tag>
            </>
          ) : (
            <Button variant="outline" size="sm" disabled={connectDisabled} onClick={onConnect} title={connectDisabled ? "Claude Code isn’t installed on this computer" : undefined}>
              Connect<span className={NARROW}> Claude Code</span>
            </Button>
          )}
        </span>
      </span>
      <span role="cell" className="flex justify-end">
        {drive.on || onFolder ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<RowMenuButton label={`More for ${drive.workspace.name}`} />} />
            <DropdownMenuContent align="end" className="w-auto min-w-[250px] *:whitespace-nowrap">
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
            onPointerEnter={showCutText}
            className="flex min-h-11 shrink-0 items-center gap-x-4 gap-y-1.5 border-t border-border bg-muted py-2 pr-5 pl-[54px] last:rounded-b-[11px] @max-[620px]/page:flex-wrap"
          >
            <span role="cell" className="flex min-w-0 grow items-start gap-2 @max-[620px]/page:basis-full">
              <RepoFolderIcon className="mt-0.5" />
              <span className="flex min-w-0 flex-col">
                <span className="flex min-w-0 items-baseline gap-2 @max-[880px]/page:flex-col @max-[880px]/page:gap-0">
                  <span {...CUT} className="max-w-full truncate text-sm font-medium">
                    {row.name}
                  </span>
                  <span {...CUT} className="max-w-full truncate text-xs text-muted-foreground">
                    {row.path}
                  </span>
                </span>
                {line ? <span className="text-xs wrap-anywhere text-muted-foreground">{line}</span> : null}
              </span>
            </span>
            {/* A fixed lane: the state's words, then Show in Finder, then Try again at its end, at the same place in every row. */}
            <span role="cell" className={cn("flex w-[252px] shrink-0 items-center @max-[620px]/page:w-full @max-[620px]/page:pl-6", row.state === "cloning" ? "gap-2" : "gap-1.5")}>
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
          <Button variant="outline" size="sm" className="max-w-full font-normal">
            <HugeiconsIcon icon={drive.keepOnThisMac ? LaptopIcon : CloudIcon} strokeWidth={1.75} className="size-[13px] text-muted-foreground" />
            {label}
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" className="size-2.5 text-muted-foreground" />
          </Button>
        }
      />
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuRadioGroup value={drive.keepOnThisMac ? "keep" : "online"} onValueChange={(value) => onKeep(value === "keep")}>
          <DropdownMenuRadioItem value="online" closeOnClick>
            <HugeiconsIcon icon={CloudIcon} strokeWidth={1.5} />
            Online-only until opened
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="keep" closeOnClick>
            <HugeiconsIcon icon={LaptopIcon} strokeWidth={1.5} />
            Keep on this Mac
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {drive.kept.length > 0 && !drive.keepOnThisMac ? (
          <p className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">
            {drive.kept.length} {drive.kept.length === 1 ? "folder is" : "folders are"} kept on this Mac. Change folders in Finder.
          </p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
