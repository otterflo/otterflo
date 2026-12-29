import { HugeiconsIcon, LockIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useAbout } from "@/features/chats/beside/about";
import { column } from "@/features/chats/beside/column";
import { FileIcon } from "@/features/files/file-icon";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { firstName } from "@/lib/storage/authors";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { ClaudeCodeMark } from "./claude-code-actions";
import { changesLabel, driveFor, timeOfDay } from "./format";
import { useClaudeCode, useDesktopDrives, useSyncStatus } from "./queries";

/**
 * "Changes from this computer" (D14), in the chat's place until it is closed: what the person's own
 * Claude Code changed in this drive today. It stays while they go through the files; an edit shows
 * in its file like an agent's (contracts/desktop.md, "Labeling Claude Code's edits").
 */
export function openChanges(): void {
  column.lend({ title: "Changes from this computer", content: <ChangesFromThisComputer />, stays: true });
}

function ChangesFromThisComputer() {
  const { me, workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const { about } = useAbout();
  const drives = useDesktopDrives();
  const sync = useSyncStatus();
  const claude = useClaudeCode();
  const tree = useTreeState();
  const drive = driveFor(drives.data, workspace.id, me.user.id);
  const files = sync.data?.find((status) => status.driveId === drive?.id)?.claudeCodeEdits ?? [];
  const device = claude.data?.device ?? "this computer";
  const person = firstName(me.user.name || me.user.email);

  return (
    <div className="flex flex-col gap-5 px-4 pt-1 pb-6">
      <div className="flex items-start gap-2.5 rounded-lg border border-agent-foreground/30 bg-agent-tint px-3 py-3">
        <ClaudeCodeMark size={28} />
        <div className="flex min-w-0 flex-col">
          <span className="text-sm font-semibold text-foreground">Claude Code on {device}</span>
          <span className="text-xs text-foreground">
            {person}’s own Claude Code, in the {drive?.name ?? workspace.name} drive
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground">Today · from the drive</span>
        {files.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
            Nothing yet today. Files Claude Code changes in {drive?.displayPath ?? "this drive"} show here.
          </p>
        ) : (
          files.map((file) => {
            const node = nodeAtPath(tree, file.path);
            const name = file.path.split("/").pop() ?? file.path;
            const open = node && about?.kind === "node" && about.id === node.id;
            return (
              <button
                key={file.path}
                type="button"
                disabled={!node}
                onClick={() => node && opener.openNode(node.id)}
                title={file.path}
                className={cn(
                  "flex h-8 items-center gap-2.5 rounded-md px-2 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:opacity-60",
                  open && "bg-selected hover:bg-selected focus-visible:bg-selected-hover",
                )}
              >
                <FileIcon name={name} />
                <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
                <span className="shrink-0 text-xs text-agent-foreground">{changesLabel(file.changes, file.newFile)}</span>
                <span className="w-9 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{timeOfDay(file.lastAt)}</span>
              </button>
            );
          })
        )}
      </div>
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
        Ran on {person}’s Claude plan. You can undo any of them in the file’s History.
      </p>
    </div>
  );
}
