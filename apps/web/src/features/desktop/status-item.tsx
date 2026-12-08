import { toast } from "@otterflo/ui/components/sonner";
import { StatusItem } from "@otterflo/ui/components/status-bar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Alert02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { bridgeErrorMessage, desktopBridge, isDesktop } from "./bridge";
import { ClaudeCodeMark } from "./claude-code-actions";
import { driveFor } from "./format";
import { panels } from "./panels";
import { revealLabel } from "./platform";
import { useDesktopDrives, useDesktopPlatform, useSyncStatus } from "./queries";

/**
 * The status bar in the Otterflo app (D11): the drive's folder after the sync state
 * ("All files synced · ~/Otterflo/Acme"), a conflict to resolve (D15), and what Claude Code
 * changed here today (D14). Nothing in a browser, or for a workspace that isn't a drive.
 */
export function DesktopStatus() {
  if (!isDesktop()) return null;
  return <DriveStatus />;
}

function DriveStatus() {
  const { me, workspace } = useActiveWorkspace();
  const drives = useDesktopDrives();
  const sync = useSyncStatus();
  const platform = useDesktopPlatform();
  const drive = driveFor(drives.data, workspace.id, me.user.id);
  if (!drive?.on || !drive.displayPath) return null;
  const status = sync.data?.find((item) => item.driveId === drive.id);
  const conflicts = status?.conflicts.length ?? 0;
  const edited = status?.claudeCodeEdits.length ?? 0;
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <StatusItem
              render={<button type="button" />}
              className="-ml-1.5"
              onClick={() =>
                drive.path && void desktopBridge()?.revealInFinder(drive.path).catch((error) => toast.error(bridgeErrorMessage(error)))
              }
            />
          }
        >
          <span aria-hidden>·</span>
          <span className="font-mono">{drive.displayPath}</span>
        </TooltipTrigger>
        <TooltipContent side="top">{revealLabel(platform)}</TooltipContent>
      </Tooltip>
      {conflicts > 0 ? (
        <StatusItem render={<button type="button" />} className="text-warning" onClick={panels.openConflict}>
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden />
          {conflicts === 1 ? "1 conflict" : `${conflicts} conflicts`}
        </StatusItem>
      ) : null}
      {edited > 0 ? (
        <StatusItem tone="agent" render={<button type="button" />} onClick={panels.openChanges}>
          <ClaudeCodeMark size={12} />
          Claude Code changed {edited === 1 ? "1 file" : `${edited} files`} today
        </StatusItem>
      ) : null}
    </>
  );
}
