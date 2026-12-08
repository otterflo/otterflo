import { useQuery } from "@tanstack/react-query";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { Cancel01Icon, File01Icon, HugeiconsIcon, LaptopProgrammingIcon, RefreshIcon, Unlink03Icon } from "@otterflo/ui/lib/icons";
import { desktopBridge, desktopMacRuns, type DesktopDrive } from "./bridge";
import { ClaudeCodeMark } from "./claude-code-actions";
import { Done, FinderFolder } from "./folder-glyphs";
import { Fact } from "./leave-out-dialog";
import { desktopKeys } from "./queries";

/**
 * D21: "Stop syncing ~/Code/acme?" for a workspace folder, from D17's switch or its menu. A cut
 * link between the folder (it stays here) and Otterflo (unchanged), then one line per thing that
 * stays or goes: every file stays, Claude Code's connection ends (when there is one), Run my tasks
 * on this computer turns off (while it's on), and the generated CLAUDE.md and AGENTS.md go
 * (contracts/desktop.md, "Workspace folder").
 */
export function StopSyncingDialog({ drive, onCancel, onStop }: { drive: DesktopDrive | null; onCancel: () => void; onStop: (drive: DesktopDrive) => void }) {
  const bridge = desktopMacRuns(desktopBridge());
  const macRuns = useQuery({
    queryKey: desktopKeys.macRuns(drive?.userId ?? "", drive?.workspace.id ?? ""),
    queryFn: () => (bridge && drive ? bridge.macRuns(drive.workspace.id, { userId: drive.userId }) : Promise.resolve(null)),
    enabled: drive !== null,
  });
  const runsHere = macRuns.data?.on ?? false;
  return (
    <AlertDialog open={drive !== null} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <AlertDialogContent className="gap-0 p-0 data-[size=default]:sm:max-w-[460px]">
        <div className="flex items-center gap-2.5 px-5 pt-[18px] pb-1.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
            <HugeiconsIcon icon={Unlink03Icon} strokeWidth={1.75} aria-hidden className="size-4" />
          </span>
          <AlertDialogTitle className="text-[16px] leading-[22px] tracking-normal">Stop syncing {drive?.displayPath}?</AlertDialogTitle>
        </div>
        <div className="flex flex-col gap-3.5 px-5 pt-3 pb-[18px]">
          <div aria-hidden className="flex items-center justify-center gap-3.5 rounded-lg border border-border bg-sidebar px-4 py-3.5">
            <div className="flex flex-col items-center gap-1.5">
              <FinderFolder size={40} />
              <span className="font-mono text-[11px] leading-[14px]">{drive?.displayPath}</span>
              <span className="text-[11px] leading-[14px] font-medium text-success">stays here</span>
            </div>
            <div className="flex items-center gap-1 pb-7">
              <CutLine />
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-destructive bg-background">
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={3} className="size-2.5 text-destructive" />
              </span>
              <CutLine />
            </div>
            <div className="flex flex-col items-center gap-1.5">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-[11px] border border-border bg-background">
                <OtterMark size={20} />
              </span>
              <span className="text-[11px] leading-[14px] font-medium">Otterflo</span>
              <span className="text-[11px] leading-[14px] text-muted-foreground">unchanged</span>
            </div>
          </div>
          <ul className="flex flex-col gap-2.5">
            <Fact icon={<Done className="size-[18px]" />} title="Every file stays on this computer">
              Repos and unpushed work too. Changes here stop uploading.
            </Fact>
            {drive?.claudeCode ? (
              <Fact icon={<ClaudeCodeMark size={18} />} title="Claude Code’s connection ends">
                Its key for this folder is deleted
              </Fact>
            ) : null}
            {runsHere ? (
              <Fact icon={<HugeiconsIcon icon={LaptopProgrammingIcon} strokeWidth={1.75} className="size-[18px] text-agent" />} title="Run my tasks on this computer turns off">
                A run going here ends.
              </Fact>
            ) : null}
            <Fact icon={<HugeiconsIcon icon={File01Icon} strokeWidth={1.75} className="size-[18px] text-muted-foreground" />} title="The generated CLAUDE.md and AGENTS.md go">
              Your own copies stay as they are
            </Fact>
          </ul>
        </div>
        <AlertDialogFooter className="mx-0 mb-0 bg-transparent">
          <span className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
            <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0" />
            Using it again picks up where it stopped.
          </span>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" shortcut="mod+enter" onClick={() => drive && onStop(drive)}>
            Stop syncing
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A dashed line, the link that is cut. */
function CutLine() {
  return (
    <svg width="44" height="8" viewBox="0 0 44 8" className="shrink-0">
      <path d="M2 4H42" className="stroke-border-focus" strokeWidth={1.5} strokeLinecap="round" strokeDasharray="2 4" />
    </svg>
  );
}
