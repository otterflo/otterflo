import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { filesStore } from "@/features/files/files-store";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { getNode, type TreeNode } from "@/lib/tree/tree-state";
import { useUpdateTask } from "./queries";
import { useSyncTaskNode } from "./task-files";
import { joinSaves, newest, withWaiting } from "./task-saves";
import type { Task, TaskSummary, UpdateTaskInput } from "./types";

/** How long a change waits for words that were still being saved when the page was left. */
const LEFT_FOR_MS = 10_000;

/** Resolves once nothing of a file waits to be saved, or when that takes too long. */
function saved(store: ReturnType<typeof filesStore>, nodeId: string): Promise<void> {
  return new Promise((resolve) => {
    let end = () => {};
    const check = () => {
      if (!store.getSnapshot().drafts[nodeId]) end();
    };
    const timer = setTimeout(() => end(), LEFT_FOR_MS);
    const off = store.subscribe(check);
    end = () => {
      off();
      clearTimeout(timer);
      resolve();
    };
    check();
  });
}

/**
 * Changes to a task whose file is open, which never race its description. The words that wait are saved
 * first, then the change goes out with the version that made, then the tree takes the file's new one. So
 * the description is never based on a version the change replaced: it is read only while `saving`.
 *
 * What is picked shows at once and stays: `task` is the task as it will be.
 */
export function useTaskChanges({
  node,
  workspaceId,
  task,
  saveState,
  onSaveNow,
}: {
  node: Pick<TreeNode, "id" | "version">;
  workspaceId: string;
  task: TaskSummary | undefined;
  /** How the file's own words stand: `saving` while some wait or are on their way. */
  saveState: "saved" | "saving" | "unsaved";
  onSaveNow: () => void;
}) {
  const session = useWorkspaceStorage();
  const { me } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspaceId));
  const update = useUpdateTask(workspaceId);
  const syncNode = useSyncTaskNode();
  const [waiting, setWaiting] = useState<UpdateTaskInput | null>(null);
  const [answer, setAnswer] = useState<Task | null>(null);

  const landing = useRef<Array<(saved: boolean) => void>>([]);
  useEffect(() => {
    if (saveState === "saving") return;
    for (const resolve of landing.current.splice(0)) resolve(saveState === "saved");
  }, [saveState]);
  useEffect(
    () => () => {
      // The page is gone, and nothing tells it anymore that the words were saved.
      const left = landing.current.splice(0);
      if (left.length > 0) void saved(filesStore(workspaceId), node.id).then(() => left.forEach((resolve) => resolve(true)));
    },
    [workspaceId, node.id],
  );

  const now = useRef({ node, task, saveState, onSaveNow });
  now.current = { node, task, saveState, onSaveNow };

  /** Saves the words that wait. False when they can't be: held back, a newer version, no connection. */
  const flush = useCallback((): Promise<boolean> => {
    if (now.current.saveState !== "saving") return Promise.resolve(now.current.saveState === "saved");
    now.current.onSaveNow();
    return new Promise((resolve) => landing.current.push(resolve));
  }, []);

  const send = useRef<(input: UpdateTaskInput) => Promise<boolean>>(() => Promise.resolve(false));
  send.current = async (input) => {
    if (!(await flush())) {
      toast.error("Your edits aren't saved yet", { description: "Save them, then change the task." });
      return false;
    }
    const { node, task } = now.current;
    if (!task) return false;
    const tree = session?.tree.getState();
    const baseVersion = (tree ? getNode(tree, node.id)?.version : null) ?? node.version ?? undefined;
    const answer = await update.mutateAsync({ task, input, baseVersion }).catch(() => null);
    if (!answer) return false;
    setAnswer(answer);
    await syncNode(node.id);
    return true;
  };
  const [saves] = useState(() => joinSaves((input) => send.current(input), setWaiting));

  /** Changes the task. True once it is saved. */
  const change = useCallback((input: UpdateTaskInput): Promise<boolean> => (now.current.task?.id ? saves.save(input) : Promise.resolve(false)), [saves]);

  const shown = useMemo(() => {
    if (!task) return undefined;
    const whoIs = (ref: string) => {
      const id = ref === "me" ? me.user.id : ref.replace(/^user:/, "");
      const name = id === me.user.id ? me.user.name : members.data?.find((member) => member.userId === id)?.name;
      return name ? { type: "user" as const, id, name } : null;
    };
    return withWaiting(newest(task, answer), waiting, whoIs);
  }, [task, answer, waiting, me.user, members.data]);

  return { task: shown, change, flush, saving: waiting !== null };
}
