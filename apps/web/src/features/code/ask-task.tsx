import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AskHere } from "@otterflo/ui/components/ask-here";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { cn } from "@otterflo/ui/lib/utils";
import { runKeys } from "@/features/runs/api";
import { errorText } from "@/features/github/pull/api";
import { isApiError } from "@/lib/http/errors";
import { wordsAfter } from "@/lib/tab-words";
import { codeApi } from "./api";
import { partNote, type ChangePart } from "./change-parts";

/** The task a change came from, and who works on it. */
export interface AskedTask {
  workspaceId: string;
  taskId: string;
  agent: { id: string; name: string };
}

/** "Otterflo goes on with ACME-142": who gets what is written here. */
export const goesOnWith = ({ agent, taskId }: Pick<AskedTask, "agent" | "taskId">): string => `${agent.name} goes on with ${taskId}`;

/**
 * Asks for more on a change that came from a task: at the part somebody pointed at, or for all of it. The
 * words go on the task as this person's comment, and its agent starts on them, on the same branch. While
 * it works, the page says so in this place: a run takes no words on its way.
 */
export function AskTask({ task, part = null, working, onDone, autoFocus = false, className }: { task: AskedTask; part?: ChangePart | null; working: boolean; onDone?: () => void; autoFocus?: boolean; className?: string }) {
  const queryClient = useQueryClient();
  const [words, setWords] = useState("");
  const ask = useMutation({
    mutationFn: (said: string) => codeApi.goOn(task.workspaceId, task.taskId, { agent: task.agent.id, note: partNote(part, said) }),
    onSuccess: (_, said) => {
      setWords((now) => wordsAfter(now, said));
      onDone?.();
    },
    // Also when it was refused because somebody else had just started it: the page shows who works.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: runKeys.running(task.workspaceId) }),
  });
  if (working) {
    return (
      <p role="status" className={cn("flex items-center gap-2 text-xs text-muted-foreground", className)}>
        <WorkingDots size={14} label="" />
        {task.agent.name} is still working on this. Ask when it is done.
      </p>
    );
  }
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <AskHere
        size={part ? "pop" : "page"}
        autoFocus={autoFocus}
        placeholder="Ask for a change"
        value={words}
        onChange={(next) => {
          setWords(next);
          if (ask.isError) ask.reset();
        }}
        onSend={() => ask.mutate(words)}
        onCancel={onDone}
        sending={ask.isPending}
      />
      {ask.isError ? (
        <p role="alert" className="px-1 text-xs text-destructive">
          {isApiError(ask.error) && ask.error.status === 409 ? `${task.agent.name} is at work on ${task.taskId} already, so this wasn't sent.` : `This wasn't sent. ${errorText(ask.error)}`}
        </p>
      ) : (
        <p className="px-1 text-xs text-muted-foreground">{goesOnWith(task)}</p>
      )}
    </div>
  );
}
