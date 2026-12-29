import { Alert02Icon } from "@otterflo/ui/lib/icons";
import { StatusIcon } from "@/shell/status-icon";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isDesktop } from "./bridge";
import { openChanges } from "./changes-panel";
import { ClaudeCodeMark } from "./claude-code-actions";
import { driveFor } from "./format";
import { panels } from "./panels";
import { useDesktopDrives, useSyncStatus } from "./queries";

/**
 * The Otterflo app's statuses (D11), beside sync in the workspace row: a conflict to resolve
 * (D15), and what Claude Code changed here today (D14). Nothing while there's neither, in a
 * browser, or for a workspace that isn't a drive. The drive's folder is in Settings › This computer.
 */
export function DesktopStatus() {
  if (!isDesktop()) return null;
  return <DriveStatus />;
}

function DriveStatus() {
  const { me, workspace } = useActiveWorkspace();
  const drives = useDesktopDrives();
  const sync = useSyncStatus();
  const drive = driveFor(drives.data, workspace.id, me.user.id);
  if (!drive?.on) return null;
  const status = sync.data?.find((item) => item.driveId === drive.id);
  const conflicts = status?.conflicts.length ?? 0;
  const edited = status?.claudeCodeEdits.length ?? 0;
  return (
    <>
      {conflicts > 0 ? (
        <StatusIcon icon={Alert02Icon} tone="warning" label={conflicts === 1 ? "1 conflict" : `${conflicts} conflicts`} onClick={panels.openConflict} />
      ) : null}
      {edited > 0 ? (
        <StatusIcon label={`Claude Code changed ${edited === 1 ? "1 file" : `${edited} files`} today`} onClick={openChanges}>
          <ClaudeCodeMark size={14} />
        </StatusIcon>
      ) : null}
    </>
  );
}
