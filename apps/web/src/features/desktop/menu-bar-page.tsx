import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  Alert02Icon,
  ArrowReloadHorizontalIcon,
  CloudDownloadIcon,
  Folder01Icon,
  HugeiconsIcon,
  PauseIcon,
  PlayIcon,
  Settings01Icon,
  SidebarTopIcon,
} from "@otterflo/ui/lib/icons";
import { formatShortcut, matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { accountInitials } from "./accounts";
import { bridgeErrorMessage, desktopShell, type DesktopAccount, type DesktopDrive, type DriveSyncStatus } from "./bridge";
import { ClaudeCodeMark } from "./claude-code-actions";
import { FinderFolder } from "./folder-glyphs";
import { menuBarSummary } from "./menu-bar";
import { addAccount as addAccountInBrowser } from "./sign-in";
import { useBridge, useClaudeCode, useDesktopAccounts, useDesktopDrives, useDesktopPlatform, useDesktopUpdates, useSyncStatus } from "./queries";

const TINTS = ["bg-tint text-primary", "bg-success/15 text-success", "bg-agent-tint text-agent-foreground", "bg-muted text-muted-foreground"];

/**
 * The menu bar extra's panel (D12), in its own small window under the otter: what's syncing, each
 * account's drives with Open folder and Open in Claude Code, then Pause syncing, Open Otterflo,
 * Add an account, Drives and settings, where updates are (as the otter's right-click menu says it),
 * and Quit.
 */
export function MenuBarPage() {
  const bridge = useBridge();
  const shell = desktopShell();
  const accounts = useDesktopAccounts();
  const drives = useDesktopDrives();
  const sync = useSyncStatus();
  const claude = useClaudeCode();
  const updates = useDesktopUpdates(shell);
  const platform = useDesktopPlatform();
  const panel = useRef<HTMLDivElement>(null);

  // The window is transparent: only the panel shows, and the window fits it.
  useLayoutEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
  }, []);
  useEffect(() => {
    const node = panel.current;
    if (!node || !shell) return;
    const observer = new ResizeObserver(() => void shell.resize(Math.ceil(node.getBoundingClientRect().height)).catch(() => undefined));
    observer.observe(node);
    return () => observer.disconnect();
  }, [shell]);

  const summary = menuBarSummary(drives.data ?? [], sync.data ?? [], platform.drives);
  const paused = summary.paused;

  const run = (action: () => Promise<unknown>) => void action().catch((error) => toast.error(bridgeErrorMessage(error)));
  const open = (page?: Parameters<NonNullable<typeof shell>["openWindow"]>[0]) => run(() => shell?.openWindow(page) ?? Promise.resolve());

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") void shell?.hideMenuBar();
      // ⌘ on the Mac, Ctrl on Windows and Linux.
      if (matchesShortcut(event, "mod+o")) open();
      else if (matchesShortcut(event, "mod+,")) open("drives");
      else if (matchesShortcut(event, "mod+q")) void shell?.quit();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <div ref={panel} className="flex w-full flex-col rounded-xl border border-black/12 bg-popover p-1.5 text-popover-foreground dark:border-white/12">
      <div className="flex items-center gap-2.5 px-2.5 pt-2 pb-2.5">
        <OtterMark variant="tile" size={28} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">{summary.title}</span>
          {summary.detail ? (
            <span className={cn("truncate text-xs", summary.conflict ? "text-warning" : "text-muted-foreground")}>{summary.detail}</span>
          ) : null}
        </div>
        {summary.conflict ? (
          <button
            type="button"
            onClick={() => open("conflict")}
            className="flex h-6 shrink-0 items-center rounded-sm border border-border bg-background px-2 text-xs font-medium outline-none hover:bg-accent focus-visible:border-border-focus"
          >
            Resolve
          </button>
        ) : null}
      </div>
      {(accounts.data ?? []).map((account, index) => (
        <AccountGroup
          key={account.userId}
          account={account}
          tint={TINTS[index % TINTS.length]!}
          drives={(drives.data ?? []).filter((drive) => drive.userId === account.userId)}
          sync={sync.data ?? []}
          canOpenClaude={claude.data?.installed ?? false}
          onReveal={(drive) => drive.path && run(() => bridge.revealInFinder(drive.path!))}
          onClaude={(drive) => run(() => bridge.openIn(drive.workspace.id, null, { userId: drive.userId }))}
        />
      ))}
      <Separator />
      <Row icon={<HugeiconsIcon icon={paused ? PlayIcon : PauseIcon} strokeWidth={2} className="size-3.5" />} onClick={() => run(() => bridge.pauseSync(!paused))}>
        {paused ? "Resume syncing" : "Pause syncing"}
      </Row>
      <Row icon={<HugeiconsIcon icon={SidebarTopIcon} strokeWidth={1.75} className="size-3.5" />} shortcut={formatShortcut("mod+o")} onClick={() => open()}>
        Open Otterflo
      </Row>
      <Row
        icon={<HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3.5" />}
        onClick={() => {
          void shell?.hideMenuBar();
          void addAccountInBrowser(bridge);
        }}
      >
        Add an account…
      </Row>
      <Row icon={<HugeiconsIcon icon={Settings01Icon} strokeWidth={1.75} className="size-3.5" />} shortcut={formatShortcut("mod+,")} onClick={() => open("drives")}>
        Drives and settings…
      </Row>
      {updates.data ? (
        <Row
          icon={<HugeiconsIcon icon={CloudDownloadIcon} strokeWidth={1.75} className="size-3.5" />}
          shortcut={updates.data.current}
          disabled={!updates.data.enabled}
          onClick={() => run(() => shell?.checkForUpdates?.() ?? Promise.resolve())}
        >
          {updates.data.label}
        </Row>
      ) : null}
      <Row shortcut={formatShortcut("mod+q")} onClick={() => void shell?.quit()}>
        Quit Otterflo
      </Row>
    </div>
  );
}

function Separator() {
  return (
    <div aria-hidden className="flex h-[9px] shrink-0 items-center">
      <div className="h-px flex-1 bg-black/8 dark:bg-white/10" />
    </div>
  );
}

function Row({
  icon,
  shortcut,
  disabled,
  onClick,
  children,
}: {
  icon?: ReactNode;
  shortcut?: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-[26px] shrink-0 items-center gap-2 rounded-sm px-2.5 text-left text-sm outline-none hover:bg-black/5 focus-visible:bg-black/5 disabled:pointer-events-none disabled:text-muted-foreground dark:hover:bg-white/8 dark:focus-visible:bg-white/8"
    >
      <span aria-hidden className="flex w-3.5 shrink-0 justify-center text-foreground/80">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut ? <span className="shrink-0 text-xs text-border-focus">{shortcut}</span> : null}
    </button>
  );
}

function AccountGroup({
  account,
  tint,
  drives,
  sync,
  canOpenClaude,
  onReveal,
  onClaude,
}: {
  account: DesktopAccount;
  tint: string;
  drives: DesktopDrive[];
  sync: DriveSyncStatus[];
  canOpenClaude: boolean;
  onReveal: (drive: DesktopDrive) => void;
  onClaude: (drive: DesktopDrive) => void;
}) {
  return (
    <>
      <Separator />
      <div className="flex h-[26px] shrink-0 items-center gap-2 px-2.5">
        <span aria-hidden className={cn("flex size-4 shrink-0 items-center justify-center rounded-full text-[8px] leading-[10px] font-bold", tint)}>
          {accountInitials(account)}
        </span>
        <span className="truncate text-xs font-semibold text-muted-foreground">{account.email}</span>
        {account.needsSignIn ? <span className="ml-auto text-2xs text-warning">Signed out</span> : null}
      </div>
      {drives.map((drive) => (
        <DriveRow
          key={drive.id}
          drive={drive}
          status={sync.find((item) => item.driveId === drive.id)}
          canOpenClaude={canOpenClaude && drive.claudeCode !== null}
          onReveal={() => onReveal(drive)}
          onClaude={() => onClaude(drive)}
        />
      ))}
    </>
  );
}

function DriveRow({
  drive,
  status,
  canOpenClaude,
  onReveal,
  onClaude,
}: {
  drive: DesktopDrive;
  status: DriveSyncStatus | undefined;
  canOpenClaude: boolean;
  onReveal: () => void;
  onClaude: () => void;
}) {
  const platform = useDesktopPlatform();
  if (!drive.on) {
    return (
      <div className="flex h-[26px] shrink-0 items-center gap-2 px-2.5 text-border-focus">
        <span aria-hidden className="size-3.5 shrink-0 rounded-[4px] border-[1.5px] border-dashed border-border-focus/70" />
        <span className="min-w-0 flex-1 truncate text-sm">{drive.name}</span>
        <span className="shrink-0 text-xs">{platform.drives ? "Not a drive" : "Not synced"}</span>
      </div>
    );
  }
  const syncing = status && (status.state === "syncing" || status.pending > 0);
  const conflicts = status?.conflicts.length ?? 0;
  const quiet = !syncing && conflicts === 0;
  const text = status?.state === "paused" ? "Paused" : status?.state === "offline" ? "Offline" : drive.keepOnThisMac ? "Up to date · kept on this Mac" : "Up to date";
  return (
    <div className="group/drive flex h-[26px] shrink-0 items-center gap-2 rounded-sm pr-1 pl-2.5 hover:bg-black/5 dark:hover:bg-white/8">
      {drive.mode === "folder" ? (
        // D25: a workspace folder shows as a folder, with its path.
        <>
          <FinderFolder size={15} />
          <span className="min-w-0 flex-1 truncate text-sm">
            {drive.name} <span className="font-mono text-[11.5px] text-border-focus">{drive.displayPath}</span>
          </span>
        </>
      ) : (
        <>
          <OtterMark variant="tile" size={14} />
          <span className="min-w-0 flex-1 truncate text-sm">{drive.name}</span>
        </>
      )}
      {syncing ? <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={2.25} aria-label="Syncing" className="size-[13px] shrink-0 text-primary" /> : null}
      {conflicts > 0 ? <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-label="Conflict" className="size-[13px] shrink-0 text-warning" /> : null}
      {quiet ? <span className="shrink-0 pr-1.5 text-xs text-border-focus group-hover/drive:hidden">{text}</span> : null}
      <span className={cn("shrink-0 items-center gap-1", quiet ? "hidden group-hover/drive:flex" : "flex")}>
        <IconButton label="Open folder" onClick={onReveal}>
          <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} className="size-[13px]" />
        </IconButton>
        {canOpenClaude ? (
          <IconButton label="Open in Claude Code" onClick={onClaude}>
            <ClaudeCodeMark size={13} />
          </IconButton>
        ) : null}
      </span>
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            onClick={onClick}
            className="flex size-[22px] items-center justify-center rounded-[5px] border border-black/8 bg-background outline-none hover:border-border-focus focus-visible:border-border-focus dark:border-white/10"
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
