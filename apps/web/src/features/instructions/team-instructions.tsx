import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { FileAddIcon, FolderOpenIcon, HistoryIcon, HugeiconsIcon, LockIcon, MessageEdit01Icon } from "@otterflo/ui/lib/icons";
import type { Team } from "@/lib/api/types";
import { at } from "@/lib/links";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath, type TreeNode } from "@/lib/tree/tree-state";
import { timeAgo } from "@/features/chats/format";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { filesStore } from "@/features/files/files-store";
import { useCanWrite } from "@/features/files/use-teams";
import { EmptyBox, SettingsCard, SkeletonRows } from "@/features/settings/settings-page";
import { useOwnTeams } from "@/features/side-panel/team-filter";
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

/** Files with the file open, and its History beside it. */
function useOpenFile(workspaceId: string) {
  const navigate = useNavigate();
  return (node: TreeNode, history: boolean) => {
    if (history) filesStore(workspaceId).openHistory(node.id);
    void navigate(at.file({ id: node.id, name: node.name }));
  };
}

/** "Your team folders' notes": one row per team folder the person can open. */
export function TeamInstructionsSection({ workspaceId }: { workspaceId: string }) {
  const teams = useOwnTeams();
  const [suggesting, setSuggesting] = useState<SuggestTarget | null>(null);
  if (teams.isPending) return <SkeletonRows rows={2} height="h-14" />;
  if (!teams.data?.length) return <EmptyBox>You aren't in a team folder yet.</EmptyBox>;
  return (
    <SettingsCard>
      {teams.data.map((team) => (
        <TeamRow key={team.id} workspaceId={workspaceId} team={team} onSuggest={setSuggesting} />
      ))}
      <SuggestDialog workspaceId={workspaceId} target={suggesting} onClose={() => setSuggesting(null)} />
    </SettingsCard>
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
    <div className="flex flex-col gap-2 border-b border-border px-5 py-2.5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-[1_1_280px] items-center gap-3">
          <TeamFolderSquare team={team} size={20} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2">
              <span className="min-w-0 text-[15px] leading-[22px] font-medium wrap-anywhere">{team.name}</span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">{path}</span>
              {canWrite ? null : <Tag tone="gray" icon={LockIcon} label="Read only for you" />}
            </span>
            <span className="text-xs text-muted-foreground">
              {file
                ? `Version ${file.version ?? 1}${file.updatedBy ? ` · ${authorLine({ name: file.updatedBy.name, agent: file.updatedBy.agent ?? null, device: file.updatedBy.device ?? null })}` : ""} · ${within(timeAgo(file.updatedAt))}`
                : "No AGENTS.md yet: agents in this team folder read only the workspace's instructions and their own"}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {file ? (
            <Button variant="ghost" size="sm" onClick={() => open(file, true)}>
              <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.75} data-icon="inline-start" />
              History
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
          ) : file ? (
            <Button variant="outline" size="sm" onClick={() => open(file, false)}>
              <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} data-icon="inline-start" />
              Edit in Files
            </Button>
          ) : (
            <Button variant="outline" size="sm" loading={creating} onClick={() => void create()}>
              <HugeiconsIcon icon={FileAddIcon} strokeWidth={1.75} data-icon="inline-start" />
              Create AGENTS.md
            </Button>
          )}
        </div>
      </div>
      {file && text.isPending ? (
        <Skeleton className="ml-8 h-10" />
      ) : preview ? (
        <p dir="auto" className="ml-8 rounded-md bg-muted px-3 py-2 text-xs wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          {preview}
        </p>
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
    <div className="flex items-center gap-2 rounded-lg border border-line-raised bg-card px-3 py-2">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium">Team instructions</span>
        <span className="truncate text-xs text-muted-foreground">{file ? teamFilePath(team.name) : `No ${teamFilePath(team.name)} yet`}</span>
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
