import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { filesStore } from "@/features/files/files-store";

/**
 * A teamspace's settings dialog, beside its instructions (contracts/memory.md, "Elsewhere"):
 * "Team memory: /Fernway/MEMORY.md · Open · History". Before Otterflo remembers anything there,
 * the file isn't made yet, and the Guide is where to add something.
 */
export function TeamMemoryLine({ workspaceId, team }: { workspaceId: string; team: { name: string } }) {
  const tree = useTreeState();
  const navigate = useNavigate();
  const path = `/${team.name}/MEMORY.md`;
  const node = nodeAtPath(tree, path);
  const file = node?.kind === "file" ? node : undefined;
  const open = (history: boolean) => {
    if (!file) return;
    if (history) filesStore(workspaceId).setHistoryOpen(true);
    void navigate(at.file({ id: file.id, name: file.name }));
  };
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-sidebar px-3 py-2">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium">Team memory</span>
        <code className="truncate font-mono text-[11.5px] text-muted-foreground">{file ? path : `No ${path} yet`}</code>
      </div>
      {file ? (
        <>
          <Button type="button" variant="ghost" size="sm" onClick={() => open(true)}>
            History
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => open(false)}>
            Open
          </Button>
        </>
      ) : (
        <Button type="button" variant="ghost" size="sm" onClick={() => void navigate(at.guide())}>
          Open the Guide
        </Button>
      )}
    </div>
  );
}
