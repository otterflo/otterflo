import { useState, type ReactNode } from "react";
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
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { ArrowDown01Icon, HugeiconsIcon, Key01Icon, Tag01Icon, Tick02Icon, Plug01Icon } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { AgentLogo } from "@/lib/agents/agent-logo";
import { bridgeErrorMessage, type DesktopDrive, type OpenApp } from "./bridge";
import { claudeCommand, openApps, serverName } from "./format";
import { useBridge, useClaudeCode, useDesktopPlatform } from "./queries";

/** Claude Code's own mark, on its tile. */
export function ClaudeCodeMark({ size = 16, className }: { size?: number; className?: string }) {
  return <AgentLogo agent={{ id: "claude-code", logo: "claude-code" }} size={size} className={className} />;
}

/** ⇧⌘C: open the drive in Claude Code with the app chosen last. */
export const OPEN_SHORTCUT = "shift+mod+c";

/**
 * Connect, Remove and Open for a drive, with the question Connect asks first: whether to label
 * Claude Code's edits with a hook in the person's own `~/.claude/settings.json` (on by default,
 * asked once; contracts/desktop.md, "Labeling Claude Code's edits").
 */
export function useClaudeCodeActions() {
  const bridge = useBridge();
  const status = useClaudeCode();
  const desktop = useDesktopPlatform();
  const [asking, setAsking] = useState<DesktopDrive | null>(null);
  const [labelEdits, setLabelEdits] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const options = (drive: DesktopDrive) => ({ userId: drive.userId });

  async function run(drive: DesktopDrive, label: string, action: () => Promise<void>, done?: string) {
    setBusy(drive.id);
    try {
      await action();
      if (done) toast.success(done);
    } catch (error) {
      toast.error(bridgeErrorMessage(error, `Couldn't ${label}.`));
    } finally {
      setBusy(null);
    }
  }

  const actions = {
    busy,
    /** Asks first, then connects. */
    connect: (drive: DesktopDrive) => {
      setLabelEdits(true);
      setAsking(drive);
    },
    reconnect: (drive: DesktopDrive) =>
      run(drive, "reconnect", () => bridge.connect(drive.workspace.id, options(drive)), `${drive.name} has a new key for Claude Code.`),
    disconnect: (drive: DesktopDrive) =>
      run(drive, "remove the connection", () => bridge.disconnect(drive.workspace.id, options(drive)), `Claude Code can't see ${drive.name} any more.`),
    openIn: (drive: DesktopDrive, app?: OpenApp) => run(drive, "open Claude Code", () => bridge.openIn(drive.workspace.id, app ?? null, options(drive))),
  };

  const alreadyLabels = status.data?.labelsEdits ?? false;
  const dialog = (
    <AlertDialog open={asking !== null} onOpenChange={(open) => (open ? undefined : setAsking(null))}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-[440px]">
        <AlertDialogHeader>
          <AlertDialogTitle>Connect {asking?.name} to Claude Code?</AlertDialogTitle>
          <AlertDialogDescription>Your own Claude Code sees this {desktop.drives ? "drive" : "folder"}’s files and tasks. You start the work; Otterflo never does.</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex flex-col gap-2 text-sm">
          <Fact icon={Plug01Icon}>
            Adds <code className="font-mono text-xs">{serverName(asking?.workspace.slug ?? "")}</code> to Claude Code, in{" "}
            <code className="font-mono text-xs">{asking?.displayPath}</code> only
          </Fact>
          <Fact icon={Key01Icon}>Makes a key for this computer: Claude Code on {status.data?.device ?? "this computer"}</Fact>
        </ul>
        {alreadyLabels ? null : (
          <label className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-sm">
            <Checkbox checked={labelEdits} onCheckedChange={(checked) => setLabelEdits(checked === true)} className="mt-px" />
            <span className="flex flex-col gap-0.5">
              <span className="flex items-center gap-1.5 font-medium">
                <HugeiconsIcon icon={Tag01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-agent" />
                Label Claude Code’s edits in Otterflo
              </span>
              <span className="text-xs text-muted-foreground">
                Adds a hook to <code className="font-mono">~/.claude/settings.json</code>, backed up first, so its changes show as Claude Code’s, with Keep and
                Rewind.
              </span>
            </span>
          </label>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            shortcut="mod+enter"
            onClick={() => {
              const drive = asking;
              setAsking(null);
              if (drive) {
                void run(
                  drive,
                  "connect",
                  () => bridge.connect(drive.workspace.id, { ...options(drive), labelEdits: !alreadyLabels && labelEdits }),
                  `Claude Code can use ${drive.name}.`,
                );
              }
            }}
          >
            Connect
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { actions, dialog, status };
}

function Fact({ icon, children }: { icon: typeof Key01Icon; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 text-muted-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** "Open in Claude Code ▾" (D13): the person's chosen app, and what it runs in the drive. */
export function OpenInButton({
  drive,
  openWith,
  onOpen,
  emphasis = false,
  size = "sm",
}: {
  drive: DesktopDrive;
  openWith: OpenApp;
  onOpen: (app: OpenApp) => void;
  emphasis?: boolean;
  size?: "sm" | "default";
}) {
  const platform = useKbdPlatform();
  const desktop = useDesktopPlatform();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="outline" size={size} className={emphasis ? "border-border-focus bg-accent" : undefined}>
            <ClaudeCodeMark size={14} />
            Open in Claude Code
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" className="size-3 text-muted-foreground" />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-[280px]">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Open {drive.name} in</DropdownMenuLabel>
          {openApps(desktop.os).map((app) => (
            <DropdownMenuItem key={app.id} onClick={() => onOpen(app.id)}>
              <AppIcon app={app.id} />
              <span className="min-w-0 flex-1 truncate">{app.label}</span>
              {app.id === openWith ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-label="Chosen" className="size-3.5 text-foreground" /> : null}
              {app.id === openWith ? (
                <DropdownMenuShortcut>{formatShortcut(OPEN_SHORTCUT, platform)}</DropdownMenuShortcut>
              ) : app.note ? (
                <span className="shrink-0 text-2xs text-muted-foreground">{app.note}</span>
              ) : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <div className="flex flex-col gap-1.5 px-2 pt-1 pb-2">
          <span className="text-2xs text-muted-foreground">Runs this, in the {desktop.drives ? "drive" : "folder"}</span>
          <code className="truncate rounded-md border border-border bg-muted px-2 py-1.5 font-mono text-xs">{claudeCommand(drive.displayPath ?? "")}</code>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The four apps' small marks (D13): Terminal and iTerm prompts, VS Code and Cursor. */
function AppIcon({ app }: { app: OpenApp }) {
  const tile = {
    terminal: "bg-[#1F1F22] text-white",
    iterm: "bg-[#14532D] text-[#4ADE80]",
    vscode: "bg-[#0E6FD6] text-white",
    cursor: "bg-[#111111] text-white",
  }[app];
  const glyph = {
    terminal: "M3 4.5L6.5 8L3 11.5M8 12H13",
    iterm: "M3 4.5L6.5 8L3 11.5M8 12H13",
    vscode: "M11 2.5L5 8L11 13.5M5 8L2.5 6M5 8L2.5 10",
    cursor: "M8 2L13.5 5V11L8 14L2.5 11V5Z",
  }[app];
  return (
    <span aria-hidden className={`inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] ${tile}`}>
      <svg viewBox="0 0 16 16" className="size-2.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d={glyph} />
      </svg>
    </span>
  );
}
