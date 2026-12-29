import { createContext, useContext, useMemo } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { readStored } from "@/lib/local-storage";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nextFreeName } from "@/lib/tree/names";
import { findChild, pathOf, shareRoots, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isMyFilesRoot } from "@/features/files/my-files";
import { nodeDelta } from "@/features/files/tree-ops";
import { useCanWrite } from "@/features/files/use-teams";
import { errorMessage } from "@/features/tasks/api";
import { useCreateTask } from "@/features/tasks/queries";
import { useTaskTeams } from "@/lib/api/use-teams";
import { lastTeamKey, tasksUi } from "@/features/tasks/tasks-ui";
import type { OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { useChatItems } from "../item-cards/item-context";
import type { RecordSavedFile } from "./record-state";

/*
 * What a record's buttons do, as the signed-in person, through the clients the app already has:
 *
 * - Save to Files / Save as table: a new file through the storage service (`createFile`, as
 *   uploads and "Save to Files" on a chat's own files write), in the person's Private folder. A
 *   chat has no folder of its own in the workspace's tree (its pasted files live in a root that
 *   Files only reads), and what an agent read with someone's plugin stays theirs until they move
 *   it. Without Private, the first team folder they can change. A taken name gets " 2", " 3"….
 * - Make a task: the new task dialog (features/tasks/task-dialogs.tsx), drafted with the record.
 * - Make tasks: that dialog makes one task, so a set's rows are made directly through the tasks
 *   API (`POST /v1/workspaces/:id/tasks`), one per row, in the team the person last made a task in.
 *
 * The gallery gives its own (`RecordActionsContext`), so nothing there reaches the API.
 */

export interface TaskDraft {
  title: string;
  description: string;
}

export interface RecordActions {
  /** Where the block's saved state is kept (./record-state.ts). */
  scope: { workspaceId: string; chatId: string | null };
  /** Writes a new file and says where; null when there is nowhere to write (the buttons stay out). */
  saveFile: ((input: { name: string; text: string; mediaType: string }) => Promise<RecordSavedFile>) | null;
  /** Opens a saved file where files open from here. */
  openFile: (file: RecordSavedFile) => void;
  /** Opens the new task dialog with a draft. */
  makeTask: ((draft: TaskDraft) => void) | null;
  /** Makes one task per draft; the keys of those made. `team` names where, for the button's confirm. */
  makeTasks: { team: string; run: (drafts: readonly TaskDraft[]) => Promise<string[]> } | null;
  /** Where a task made from a record opens from here. */
  taskLink?: (key: string) => { href: string; onOpen: () => void };
}

/** Actions a gallery or a test gives instead of the live ones. */
export const RecordActionsContext = createContext<RecordActions | null>(null);

export function useGivenRecordActions(): RecordActions | null {
  return useContext(RecordActionsContext);
}

/** The folder Save writes to: the person's Private folder, else the first team folder they can change. */
export function saveFolder(state: TreeState, canWrite: (rootId: string) => boolean): TreeNode | null {
  const roots = shareRoots(state);
  return roots.find((root) => isMyFilesRoot(root)) ?? roots.find((root) => canWrite(root.id)) ?? null;
}

/** How many names to try when another tab took the one picked. */
const NAME_TRIES = 20;

/** The live actions, for an answer in a workspace. */
export function useLiveRecordActions(): RecordActions {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const canWrite = useCanWrite();
  const opener = useOpenItem();
  const chatId = useChatItems()?.chatId ?? null;
  const { teams } = useTaskTeams();
  const create = useCreateTask(workspace.id);
  const createTask = create.mutateAsync;

  return useMemo<RecordActions>(() => {
    const last = readStored(lastTeamKey(workspace.id), "", (value): value is string => typeof value === "string");
    const team = teams.find((item) => item.id === last) ?? teams[0] ?? null;

    const saveFile: RecordActions["saveFile"] = session
      ? async ({ name, text, mediaType }) => {
          const state = session.tree.getState();
          const folder = saveFolder(state, canWrite);
          if (!folder) throw new Error("There's no folder you can change.");
          const tried = new Set<string>();
          for (let attempt = 0; ; attempt++) {
            const free = nextFreeName(name, (candidate) => tried.has(candidate) || Boolean(findChild(session.tree.getState(), folder.id, candidate)));
            try {
              const result = await session.storage.createFile({ parentId: folder.id, name: free, body: new Blob([text], { type: mediaType }), mediaType });
              const latest = session.tree.getState();
              const delta = nodeDelta(latest, result.node);
              if (delta) session.tree.load(delta);
              const path = pathOf(session.tree.getState(), result.node.id) ?? `${pathOf(latest, folder.id) ?? `/${folder.name}`}/${result.node.name}`;
              return { nodeId: result.node.id, path: path.replace(/^\//, "") };
            } catch (error) {
              if (isApiError(error, "name_taken") && attempt < NAME_TRIES) {
                tried.add(free);
                continue;
              }
              throw error;
            }
          }
        }
      : null;

    return {
      scope: { workspaceId: workspace.id, chatId },
      saveFile,
      openFile: (file) => opener.openNode(file.nodeId, { chat: chatId, name: file.path.split("/").pop() ?? null }),
      makeTask: (draft) => tasksUi.openQuickCreate({ ...(team ? { teamId: team.id } : {}), title: draft.title, description: draft.description }),
      makeTasks: team
        ? {
            team: team.name,
            run: async (drafts) => {
              const keys: string[] = [];
              for (const draft of drafts) {
                try {
                  const task = await createTask({ teamId: team.id, title: draft.title, description: draft.description });
                  if (task.id) keys.push(task.id);
                } catch (error) {
                  toast.error(keys.length ? `Made ${keys.length} of ${drafts.length} tasks` : "Couldn't make the tasks", { description: errorMessage(error) });
                  break;
                }
              }
              return keys;
            },
          }
        : null,
      taskLink: (key) => {
        const item: OpenItem = { kind: "task", id: key, title: null };
        return { href: opener.href(item, { chat: chatId }), onOpen: () => opener.open(item, { chat: chatId }) };
      },
    };
  }, [workspace.id, session, canWrite, opener, chatId, teams, createTask]);
}
