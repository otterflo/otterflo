import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { Clock01Icon, FileAddIcon, FolderOpenIcon, HugeiconsIcon, LockIcon, MessageEdit01Icon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { at } from "@/lib/links";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath, type TreeNode } from "@/lib/tree/tree-state";
import { teamIconFor } from "@/lib/teams/team-icons";
import { timeAgo } from "@/features/chats/format";
import { filesStore } from "@/features/files/files-store";
import { useCanWrite } from "@/features/files/use-teams";
import { authorLine, firstLines, teamFilePath, within } from "./model";
import { SuggestDialog, type SuggestTarget } from "./suggest-dialog";

/*
 * Each team's instructions are its folder's own AGENTS.md (contracts/agents-anywhere.md,
 * "Instructions"): the team's people change it in Files, as any document, with its versions there.
 * Someone on the team who can only read the folder suggests a change instead, which waits for the
 * owners and admins. Agents never write it directly: they ask with update_instructions.
 */

/** The file's text, read when it is shown (and again when it changes). */
function useFileText(node: TreeNode | undefined) {
  const session = useWorkspaceStorage();
  return useQuery({
    queryKey: ["storage", node?.id ?? "", node?.version ?? 0, "text"],
    queryFn: async () => (await session!.storage.getText(node!.id)).text,
    enabled: Boolean(session && node && node.kind === "file"),
    staleTime: Infinity,
  });
}

/** Files with the file open, and its version history beside it. */
function useOpenFile(workspaceId: string) {
  const navigate = useNavigate();
  return (node: TreeNode, history: boolean) => {
    if (history) filesStore(workspaceId).setHistoryOpen(true);
    void navigate(at.file({ id: node.id, name: node.name }));
  };
}

/** "Your teams' instructions": one row per team the person is on. */
export function TeamInstructionsSection({ workspaceId }: { workspaceId: string }) {
  const teams = useQuery(teamsQuery(workspaceId));
  const [suggesting, setSuggesting] = useState<SuggestTarget | null>(null);
  const mine = (teams.data ?? []).filter((team) => team.isMember).sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral));
  if (teams.isPending) return <Skeleton className="h-[120px] rounded-xl" />;
  return (
    <div className="flex flex-col rounded-xl border border-border bg-background">
      {mine.map((team) => (
        <TeamRow key={team.id} workspaceId={workspaceId} team={team} onSuggest={setSuggesting} />
      ))}
      {mine.length === 0 ? <p className="px-3.5 py-3 text-sm text-muted-foreground">You aren't on a team yet.</p> : null}
      <SuggestDialog workspaceId={workspaceId} target={suggesting} onClose={() => setSuggesting(null)} />
    </div>
  );
}

function TeamRow({ workspaceId, team, onSuggest }: { workspaceId: string; team: Team; onSuggest: (target: SuggestTarget) => void }) {
  const tree = useTreeState();
  const session = useWorkspaceStorage();
  const canWrite = useCanWrite()(team.rootId);
  const open = useOpenFile(workspaceId);
  const path = teamFilePath(team.name);
  const node = nodeAtPath(tree, path);
  const file = node?.kind === "file" ? node : undefined;
  const text = useFileText(file);
  const [creating, setCreating] = useState(false);

  const create = async () => {
    if (!session) return;
    setCreating(true);
    try {
      const made = await session.storage.createFile({ parentId: team.rootId, name: "AGENTS.md", body: `# ${team.name}\n\n`, mediaType: "text/markdown" });
      open(made.node, false);
    } catch (error) {
      toast.error("Couldn't make the file", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setCreating(false);
    }
  };

  const preview = firstLines(text.data ?? "");
  return (
    <div className="flex flex-col gap-2 border-b border-border px-3.5 py-3 last:border-b-0">
      <div className="flex items-center gap-2.5">
        <TeamSquare color={team.color} icon={teamIconFor(team)} size={20} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2 text-sm font-medium">
            {team.name}
            <code className="truncate font-mono text-[11.5px] font-normal text-muted-foreground">{path}</code>
            {!canWrite ? (
              <span className="flex h-[18px] shrink-0 items-center gap-1 rounded-[4px] bg-muted px-1.5 text-[11px] font-medium text-muted-foreground">
                <HugeiconsIcon icon={LockIcon} strokeWidth={2} aria-hidden className="size-[11px]" />
                Read only for you
              </span>
            ) : null}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {file
              ? `Version ${file.version ?? 1}${file.updatedBy ? ` · ${authorLine({ name: file.updatedBy.name, agent: file.updatedBy.agent ?? null, device: file.updatedBy.device ?? null })}` : ""} · ${within(timeAgo(file.updatedAt))}`
              : "No AGENTS.md yet: agents on this team read only the workspace's instructions and their own"}
          </span>
        </div>
        {file ? (
          <>
            <Button variant="ghost" size="sm" onClick={() => open(file, true)}>
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} data-icon="inline-start" />
              History
            </Button>
            {canWrite ? (
              <Button variant="outline" size="sm" onClick={() => open(file, false)}>
                <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} data-icon="inline-start" />
                Edit in Files
              </Button>
            ) : null}
          </>
        ) : canWrite ? (
          <Button variant="outline" size="sm" loading={creating} onClick={() => void create()}>
            <HugeiconsIcon icon={FileAddIcon} strokeWidth={1.75} data-icon="inline-start" />
            Create AGENTS.md
          </Button>
        ) : null}
        {!canWrite ? (
          <Button
            variant="outline"
            size="sm"
            disabled={Boolean(file) && text.isPending}
            onClick={() => onSuggest({ scope: "team", team: { id: team.id, name: team.name }, content: text.data ?? "", version: file?.version ?? 0 })}
          >
            <HugeiconsIcon icon={MessageEdit01Icon} strokeWidth={1.75} data-icon="inline-start" />
            Suggest a change
          </Button>
        ) : null}
      </div>
      {file ? (
        text.isPending ? (
          <Skeleton className="ml-[30px] h-10" />
        ) : preview ? (
          <pre className="ml-[30px] rounded-md bg-sidebar px-2.5 py-2 font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-muted-foreground">{preview}</pre>
        ) : null
      ) : null}
    </div>
  );
}

/** The team dialog's line (contracts/agents-anywhere.md, "Screens"): "Team instructions: /Marketing/AGENTS.md", Open, History. */
export function TeamInstructionsLine({ workspaceId, team }: { workspaceId: string; team: { name: string } }) {
  const tree = useTreeState();
  const open = useOpenFile(workspaceId);
  const node = nodeAtPath(tree, teamFilePath(team.name));
  const file = node?.kind === "file" ? node : undefined;
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-sidebar px-3 py-2">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-[13px] font-medium">Team instructions</span>
        <code className="truncate font-mono text-[11.5px] text-muted-foreground">{file ? teamFilePath(team.name) : `No ${teamFilePath(team.name)} yet`}</code>
      </div>
      {file ? (
        <>
          <Button type="button" variant="ghost" size="sm" onClick={() => open(file, true)}>
            History
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => open(file, false)}>
            Open
          </Button>
        </>
      ) : null}
    </div>
  );
}
