import { Link } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { OtterAppIcon } from "@otterflo/ui/components/otter-app-icon";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowUpRight01Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  FolderOpenIcon,
  HugeiconsIcon,
  InformationCircleIcon,
  LockIcon,
  MoreHorizontalIcon,
  Refresh01Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { SettingsPage } from "@/features/settings/settings-page";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { bridgeErrorMessage, type DesktopDrive, type OpenApp } from "./bridge";
import { ClaudeCodeMark, OpenInButton, useClaudeCodeActions } from "./claude-code-actions";
import { serverName, shortDate } from "./format";
import { revealLabel } from "./platform";
import { useBridge, useDesktopDrives, useDesktopPlatform } from "./queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { toast } from "@otterflo/ui/components/sonner";
import { useState } from "react";

/** Anthropic's page for installing Claude Code. */
export const GET_CLAUDE_CODE_URL = "https://docs.claude.com/en/docs/claude-code/setup";

/**
 * Settings › This computer › Claude Code (D13, D13b): the person's own Claude Code, found on this
 * Mac, and a connection for each drive. Otterflo never signs in to it or starts work in it.
 */
export function ClaudeCodePage() {
  const { workspace } = useActiveWorkspace();
  const bridge = useBridge();
  const drives = useDesktopDrives();
  const platform = useDesktopPlatform();
  // Where a workspace can't be a drive (Windows, Linux), Claude Code works in its folder.
  const unit = platform.drives ? "drive" : "folder";
  const { actions, dialog, status } = useClaudeCodeActions();
  const [checking, setChecking] = useState(false);
  const installed = status.data?.installed ?? false;

  async function checkAgain() {
    setChecking(true);
    try {
      await bridge.claudeCode({ checkAgain: true });
      await status.refetch();
    } catch (error) {
      toast.error(bridgeErrorMessage(error));
    } finally {
      setChecking(false);
    }
  }

  const rows = drives.data ?? [];
  // Drives first, the active workspace's on top; then the workspaces that aren't drives.
  const ordered = [...rows].sort((a, b) => Number(b.on) - Number(a.on) || Number(b.workspace.id === workspace.id) - Number(a.workspace.id === workspace.id));
  const example = ordered.find((drive) => drive.on)?.workspace.slug ?? workspace.slug;

  return (
    <SettingsPage title="Claude Code" description={`Work on a ${unit} with your own Claude Code. Each ${unit} gets its own connection.`}>
      <div className="-mt-3 flex flex-col gap-5">
        <HowItWorks unit={unit} />
        {status.isPending ? (
          <Skeleton className="h-[66px] rounded-lg" />
        ) : installed ? (
          <div className="flex items-center gap-3 rounded-lg border border-border px-4 py-3.5">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-5 shrink-0 text-success" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-semibold">Claude Code is installed</span>
              <span className="truncate text-xs text-muted-foreground">
                {status.data?.version ? `Version ${status.data.version} · ` : null}
                {status.data?.path} · you sign in to it yourself
              </span>
            </div>
            <Button variant="outline" size="sm" disabled={checking} onClick={() => void checkAgain()}>
              {checking ? <Spinner variant="current" className="size-3" /> : null}
              Check again
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border-focus px-4 py-3.5">
            <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
              <span className="text-sm font-semibold">Claude Code not found</span>
              <span className="text-xs text-muted-foreground">Install it, sign in to it with your Claude plan, then check again.</span>
            </div>
            <Button variant="outline" size="sm" disabled={checking} onClick={() => void checkAgain()}>
              {checking ? <Spinner variant="current" className="size-3" /> : null}
              Check again
            </Button>
            <a href={GET_CLAUDE_CODE_URL} target="_blank" rel="noreferrer" className={cn(buttonVariants({ size: "sm" }))}>
              Get Claude Code
              <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} data-icon="inline-end" className="size-3" />
            </a>
          </div>
        )}

        <div role="table" aria-label={platform.drives ? "Drives and Claude Code" : "Folders and Claude Code"} className="flex flex-col overflow-clip rounded-lg border border-border">
          <div role="row" className="flex h-8 shrink-0 items-center border-b border-border bg-muted px-4 text-xs font-medium text-muted-foreground">
            <span role="columnheader" className="flex-1">
              {platform.drives ? "Drive" : "Folder"}
            </span>
            <span role="columnheader" className="w-[276px] shrink-0 @max-[820px]/page:hidden">
              Connection to Claude Code
            </span>
            <span role="columnheader" className="w-[230px] shrink-0 @max-[820px]/page:hidden">
              <span className="sr-only">Actions</span>
            </span>
          </div>
          {drives.isPending ? (
            <div className="flex flex-col gap-px p-2">
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
            </div>
          ) : rows.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground">No workspaces yet.</p>
          ) : (
            ordered.map((drive) => (
              <DriveRow
                key={drive.id}
                drive={drive}
                installed={installed}
                openWith={status.data?.openWith ?? "terminal"}
                busy={actions.busy === drive.id}
                current={drive.workspace.id === workspace.id}
                onConnect={() => actions.connect(drive)}
                onReconnect={() => void actions.reconnect(drive)}
                onRemove={() => void actions.disconnect(drive)}
                onOpen={(app) => void actions.openIn(drive, app)}
                unit={unit}
                revealLabel={revealLabel(platform)}
                onReveal={() => drive.path && void bridge.revealInFinder(drive.path).catch((error) => toast.error(bridgeErrorMessage(error)))}
              />
            ))
          )}
        </div>

        <p className="flex items-start gap-2.5 pl-0.5 text-xs leading-[18px] text-muted-foreground">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          <span>
            Connect adds the <code className="text-foreground">{serverName(example)}</code> MCP server to your own Claude Code, with a
            token made for this computer and this {unit} only. Remove it here at any time. Otterflo never starts work in your Claude Code; you do.
          </span>
        </p>
      </div>
      {dialog}
    </SettingsPage>
  );
}

/** Your Claude Code → one drive, on your own plan (D13's first card). */
function HowItWorks({ unit }: { unit: "drive" | "folder" }) {
  return (
    <div className="flex items-center gap-3.5 rounded-lg border border-border bg-muted px-4.5 py-3.5 @max-[820px]/page:flex-wrap">
      <div className="flex shrink-0 items-center gap-2">
        <ClaudeCodeMark size={28} />
        <div className="flex flex-col">
          <span className="text-xs font-semibold">Your Claude Code</span>
          <span className="text-2xs text-muted-foreground">your Claude plan</span>
        </div>
      </div>
      <svg aria-hidden width="70" height="16" viewBox="0 0 70 16" className="shrink-0 text-line-number">
        <path d="M2 8H66M60 3L66 8L60 13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="flex shrink-0 items-center gap-2">
        <OtterAppIcon size={28} />
        <div className="flex flex-col">
          <span className="text-xs font-semibold">One {unit}</span>
          <span className="text-2xs text-muted-foreground">files + tasks over MCP</span>
        </div>
      </div>
      <div aria-hidden className="w-px shrink-0 self-stretch bg-border @max-[820px]/page:hidden" />
      <div className="flex min-w-0 flex-1 items-center gap-2.5 @max-[820px]/page:basis-full">
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-[18px] shrink-0 text-success" />
        <span className="text-sm">Runs on your Claude plan, in your own Claude Code. Otterflo never sees your Claude login.</span>
      </div>
    </div>
  );
}

function DriveRow({
  drive,
  installed,
  openWith,
  busy,
  current,
  onConnect,
  onReconnect,
  onRemove,
  onOpen,
  unit,
  revealLabel,
  onReveal,
}: {
  drive: DesktopDrive;
  installed: boolean;
  openWith: OpenApp;
  busy: boolean;
  current: boolean;
  onConnect: () => void;
  onReconnect: () => void;
  onRemove: () => void;
  onOpen: (app: OpenApp) => void;
  unit: "drive" | "folder";
  revealLabel: string;
  onReveal: () => void;
}) {
  if (!drive.on) {
    return (
      <div
        role="row"
        className="flex h-11 shrink-0 items-center border-b border-border pr-3 pl-4 last:border-b-0 @max-[820px]/page:h-auto @max-[820px]/page:flex-col @max-[820px]/page:items-stretch @max-[820px]/page:gap-0.5 @max-[820px]/page:py-2.5"
      >
        <span role="cell" className="flex min-w-0 flex-1 items-center gap-2.5">
          <span aria-hidden className="size-6 shrink-0 rounded-sm border-[1.5px] border-dashed border-border-focus" />
          <span className="truncate text-sm text-muted-foreground">{drive.name}</span>
        </span>
        <span role="cell" className="w-[506px] shrink-0 text-xs text-muted-foreground @max-[820px]/page:w-auto @max-[820px]/page:pl-8.5">
          Not a {unit} on this computer. Turn it on in{" "}
          <Link {...at.drives()} className="text-link hover:underline">
            {unit === "drive" ? "Drives" : "Folders"}
          </Link>{" "}
          to connect it.
        </span>
      </div>
    );
  }
  const connected = drive.claudeCode !== null;
  return (
    // In a narrow page the connection stands under the name, and in the narrowest its buttons do too.
    <div
      role="row"
      className="flex min-h-14 shrink-0 items-center border-b border-border pr-3 pl-4 last:border-b-0 @max-[820px]/page:grid @max-[820px]/page:h-auto @max-[820px]/page:grid-cols-[minmax(0,1fr)_auto] @max-[820px]/page:gap-x-3 @max-[820px]/page:gap-y-1.5 @max-[820px]/page:py-2.5"
    >
      <span role="cell" className="flex min-w-0 flex-1 items-center gap-2.5 pr-3 @max-[820px]/page:pr-0 @max-[420px]/page:col-span-full">
        <WorkspaceAvatar name={drive.workspace.name} logo={drive.workspace.logo} color={drive.workspace.color} size={24} />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{drive.name}</span>
          <span className="truncate text-xs text-muted-foreground">{drive.email}</span>
        </span>
      </span>
      <span role="cell" className="flex w-[276px] shrink-0 flex-col @max-[820px]/page:order-1 @max-[820px]/page:col-span-full @max-[820px]/page:w-auto @max-[820px]/page:pl-8.5">
        {connected ? (
          <>
            <span className="flex items-center gap-1.5 text-sm font-medium text-success">
              <span aria-hidden className="size-[7px] rounded-full bg-success" />
              Connected
            </span>
            <span className="text-xs text-muted-foreground">Own token for this computer · since {shortDate(drive.claudeCode?.connectedAt)}</span>
          </>
        ) : (
          <>
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <span aria-hidden className="size-[7px] rounded-full border-[1.5px] border-border-focus" />
              Not connected
            </span>
            <span className="text-xs text-muted-foreground">Claude Code can’t see this {unit} yet</span>
          </>
        )}
      </span>
      <span
        role="cell"
        className="flex w-[230px] shrink-0 items-center justify-end gap-1.5 @max-[820px]/page:w-auto @max-[420px]/page:order-2 @max-[420px]/page:col-span-full @max-[420px]/page:justify-start @max-[420px]/page:pl-8.5"
      >
        {busy ? <Spinner variant="current" className="size-3.5 text-muted-foreground" aria-label="Working" /> : null}
        {connected ? (
          <>
            <OpenInButton drive={drive} openWith={openWith} onOpen={onOpen} emphasis={current} />
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger
                  render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`More for ${drive.name}`} />} />}
                >
                  <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
                </TooltipTrigger>
                <TooltipContent>More</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem onClick={onReveal}>
                  <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.5} />
                  {revealLabel}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onReconnect}>
                  <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.5} />
                  Reconnect with a new key
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={onRemove}>
                  <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
                  Remove connection
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : (
          <Button size="sm" shortcut={current ? "mod+enter" : undefined} disabled={!installed || busy} onClick={onConnect}>
            Connect Claude Code
          </Button>
        )}
      </span>
    </div>
  );
}
