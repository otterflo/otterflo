import type { ComponentType } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Cancel01Icon, File01Icon, HugeiconsIcon, LockIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { firstName } from "@/lib/storage/authors";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import type { ChatPanelProps } from "@/shell/slots";
import { isDesktop } from "./bridge";
import { ClaudeCodeMark } from "./claude-code-actions";
import { changesLabel, driveFor, timeOfDay } from "./format";
import { panels, usePanels } from "./panels";
import { useClaudeCode, useDesktopDrives, useSyncStatus } from "./queries";

/**
 * The chat column, or in the Otterflo app "Changes from this computer" (D14) while it is open: what the
 * person's own Claude Code changed in this drive today. Its edits then show in the editor like an
 * agent's, with Keep and Rewind (contracts/desktop.md, "Labeling Claude Code's edits").
 */
export function withChangesFromThisMac(ChatPanel: ComponentType<ChatPanelProps>): ComponentType<ChatPanelProps> {
  function ChatOrChanges(props: ChatPanelProps) {
    const { changes } = usePanels();
    if (!changes || !isDesktop()) return <ChatPanel {...props} />;
    return <ChangesFromThisMac {...props} />;
  }
  return ChatOrChanges;
}

function ChangesFromThisMac({ activeFile, openFile }: ChatPanelProps) {
  const { me, workspace } = useActiveWorkspace();
  const drives = useDesktopDrives();
  const sync = useSyncStatus();
  const claude = useClaudeCode();
  const tree = useTreeState();
  const drive = driveFor(drives.data, workspace.id, me.user.id);
  const files = sync.data?.find((status) => status.driveId === drive?.id)?.claudeCodeEdits ?? [];
  const device = claude.data?.device ?? "this computer";
  const person = firstName(me.user.name || me.user.email);

  return (
    <section aria-label="Changes from this computer" className="flex h-full min-h-0 flex-col">
      <header className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-4">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">Changes from this computer</h2>
        <span className="text-xs text-muted-foreground">Today</span>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Back to the chat" onClick={panels.closeChanges} />}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
          </TooltipTrigger>
          <TooltipContent>Back to the chat</TooltipContent>
        </Tooltip>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-4 pb-6">
        <div className="flex items-start gap-2.5 rounded-lg border border-agent/30 bg-agent-tint px-3 py-3">
          <ClaudeCodeMark size={28} />
          <div className="flex min-w-0 flex-col">
            <span className="text-sm font-semibold text-agent-foreground">Claude Code on {device}</span>
            <span className="text-xs text-foreground">
              {person}’s own Claude Code, in the {drive?.name ?? workspace.name} drive
            </span>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">Files · from the drive</span>
          {files.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
              Nothing yet today. Files Claude Code changes in {drive?.displayPath ?? "this drive"} show here.
            </p>
          ) : (
            files.map((file) => {
              const node = nodeAtPath(tree, file.path);
              const name = file.path.split("/").pop() ?? file.path;
              const open = node && activeFile?.nodeId === node.id;
              return (
                <button
                  key={file.path}
                  type="button"
                  disabled={!node}
                  onClick={() => node && openFile(node.id)}
                  title={file.path}
                  className={cn(
                    "flex h-8 items-center gap-2.5 rounded-md px-2 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:opacity-60",
                    open && "bg-accent",
                  )}
                >
                  <HugeiconsIcon icon={File01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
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
          Ran on {person}’s Claude plan. Every change can be rewound, like an agent’s.
        </p>
      </div>
    </section>
  );
}
