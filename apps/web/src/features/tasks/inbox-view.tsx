import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { ChatItemsProvider, ChatMarkdown } from "@/features/chats/chat-markdown";
import { firstName } from "@/features/chats/format";
import { designPathOf } from "@/features/design/review/checks";
import { answeredItems } from "@/features/inbox/answered";
import { ItemBody, ItemFooter, ItemSheet, useItemState } from "@/features/inbox/item-page";
import { Aside, MainAnswer, Quote, useAnswer } from "@/features/inbox/item-parts";
import type { InboxViewProps } from "@/features/inbox/rows";
import { WhatItMade } from "@/features/inbox/what-it-made";
import { taskRowKey, type TaskToCheckRow } from "./inbox-rows";
import { canFinish, doneText, finishTasks, putBack } from "./mark-done";
import { activityQuery, taskKeys, taskQuery, useSendMove } from "./queries";
import { useCanChangeTask } from "./task-files";
import type { TaskSummary } from "./types";

/*
 * A task that waits for the person's look: what was asked, what the agent made, the newest comment, and
 * Mark done (⌘↵). A design somebody asked for is said yes to on the task itself, where it stands with
 * what to know before a yes.
 */

export function TaskToCheckView({ item: { task }, line, onAnswered }: InboxViewProps<TaskToCheckRow>) {
  const { me, workspace } = useActiveWorkspace();
  const whole = useQuery(taskQuery(workspace.id, task.id!));
  const activity = useQuery(activityQuery(workspace.id, task.id!));
  const { open } = useItemState();
  const canChange = useCanChangeTask();
  const finish = useFinish();
  const { answer, state } = useAnswer(onAnswered);
  const newest = [...(activity.data ?? [])].sort((a, b) => b.at.localeCompare(a.at));
  const run = newest.find((entry) => entry.type === "run")?.run ?? null;
  const comment = newest.find((entry) => entry.type === "comment")?.comment ?? null;
  const asked = whole.data?.description.trim();
  const toApprove = designPathOf(task) !== null;
  const mayFinish = canChange(task) && canFinish(whole.data ?? task);
  return (
    <ItemBody title={line.title} detail={[line.from, line.note].filter(Boolean).join(" · ")}>
      <ItemSheet>
        {asked ? (
          <ChatItemsProvider>
            <ChatMarkdown text={asked} size="reading" />
          </ChatItemsProvider>
        ) : whole.isSuccess && !run && !comment ? (
          <Aside>It has no description.</Aside>
        ) : null}
        {run ? <WhatItMade runId={run.id} mine={task.startedBy?.id === me.user.id} /> : null}
        {comment ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Aside>{comment.author.agent?.name ?? (comment.author.userId === me.user.id ? "You" : firstName(comment.author.name))} wrote</Aside>
            <Quote>{comment.content}</Quote>
          </div>
        ) : null}
        {toApprove ? (
          <ItemFooter words="Look at the design on its task, then approve it there" opens={false}>
            {open ? <MainAnswer onClick={open.onOpen}>{open.label}</MainAnswer> : null}
          </ItemFooter>
        ) : (
          <ItemFooter note={mayFinish ? null : "Only people who can change the task can mark it done."}>
            {mayFinish ? (
              <MainAnswer {...state("done")} onClick={() => void answer("done", () => finish(whole.data ?? task), { failed: `Couldn't finish ${task.id}` })}>
                Mark done
              </MainAnswer>
            ) : null}
          </ItemFooter>
        )}
      </ItemSheet>
    </ItemBody>
  );
}

export interface FinishContext {
  workspaceId: string;
  queryClient: QueryClient;
  /** Moves a task (`useSendMove`). */
  send: ReturnType<typeof useSendMove>;
  notify?: Pick<typeof toast, "success" | "error">;
}

/** Marks it done and says so, with Undo. Throws when it couldn't, so the item stays. */
export async function finishTask({ workspaceId, queryClient, send, notify = toast }: FinishContext, task: TaskSummary): Promise<void> {
  const finished = await finishTasks([task], queryClient.getQueryData<TaskSummary[]>(taskKeys.list(workspaceId, {})) ?? [], send);
  if (finished.left.length) throw new Error(finished.left[0]!.why);
  const undo = async () => {
    const [stuck] = await putBack(finished.done, send);
    if (stuck) notify.error(`Couldn't put back ${task.id}`, { description: stuck.why });
    else answeredItems.back(taskRowKey(task.id!));
    void queryClient.invalidateQueries({ queryKey: taskKeys.lists(workspaceId) });
  };
  notify.success(doneText(finished), { action: { label: "Undo", onClick: () => void undo() } });
}

function useFinish(): (task: TaskSummary) => Promise<void> {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const send = useSendMove(workspace.id);
  return (task) => finishTask({ workspaceId: workspace.id, queryClient, send }, task);
}
