import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { chatsListQuery } from "@/features/chats/api";
import { chatWorkQuery } from "@/features/chats/chat-work";
import { useNow } from "@/features/chats/use-now";
import { placesOf } from "@/features/files/home/place";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { useRunning } from "@/features/runs/use-running";
import { useTaskFiles } from "@/features/tasks/task-files";
import { useTaskReader } from "@/features/tasks/use-task-reader";
import type { TaskSummary } from "@/features/tasks/types";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import type { TreeNode } from "@/lib/tree/tree-state";
import type { CommandPlace } from "@/shell/commands";
import { chatFacts, fileFacts, folderPlace, resultFacts, taskFacts, waitingThings, type Found, type RowFacts, type RowWorld } from "./row-facts";

const NO_CHATS: readonly Chat[] = [];

/**
 * How a thing stands, its team folder and when it changed, for the rows of ⌘K (./row-facts.ts). Every source
 * of the palette calls it: the lists are the app's own, read once.
 *
 *   const facts = useRowFacts();
 *   return { id: `file:${node.id}`, label, icon, ...facts.file(node), run };
 */
export function useRowFacts(): {
  file: (node: TreeNode) => RowFacts;
  task: (task: TaskSummary) => RowFacts;
  chat: (chat: Chat) => RowFacts;
  result: (result: Found) => RowFacts;
  /** The team folder with this root, for what isn't in the tree: a database. */
  folder: (rootId: string) => CommandPlace | undefined;
} {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const { byRoot } = useTeamsByRoot();
  const reader = useTaskReader(workspace.id);
  const { taskOf } = useTaskFiles();
  const chats = useQuery(chatsListQuery(workspace.id)).data ?? NO_CHATS;
  const work = useQuery(chatWorkQuery(workspace.id)).data;
  const { rows, loaded } = useRunning();
  const now = useNow(60_000);

  return useMemo(() => {
    const world: RowWorld = { tree, places: placesOf(tree, byRoot), reader, taskOf, chats, work, running: loaded ? rows : null, now: new Date(now) };
    const waiting = waitingThings(world);
    return {
      file: (node) => fileFacts(node, world, waiting),
      task: (task) => taskFacts(task, world),
      chat: (chat) => chatFacts(chat, world),
      result: (result) => resultFacts(result, world, waiting),
      folder: (rootId) => folderPlace(world.places.ofRoot(rootId)),
    };
  }, [tree, byRoot, reader, taskOf, chats, work, rows, loaded, now]);
}
