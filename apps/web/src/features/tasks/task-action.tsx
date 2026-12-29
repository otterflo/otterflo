import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { HugeiconsIcon, StopIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { STOP_SHORTCUT } from "@/features/chats/keys";
import { useTaskStopConfirm } from "@/features/swarms/stop-confirm";
import { AgentPicker } from "./agent-picker";
import { DesignAnswer } from "./design-to-approve";
import { useStopRun } from "./queries";
import { approvesDesign, awaitsReviewOf, canStart } from "./task-display";
import type { Task, UpdateTaskInput } from "./types";

/**
 * The one thing to do with a task, at the right of its title: stop the agent that works on it, say yes to
 * the design it asks for, say that it is done when it waits for this person, or start an agent.
 */
export function TaskAction({
  task,
  place,
  canChange,
  me,
  leads,
  picking,
  onPicking,
  onChange,
  onDone,
}: {
  task: Task;
  /** Where an agent works: the project's or the team folder's name. */
  place: string;
  canChange: boolean;
  /** Who is looking. An agent that works for them they can stop, also where they can't change the task. */
  me: string;
  /** The agent at work started others: stopping it stops them too, so it asks first and lists them. */
  leads: boolean;
  /** Whether "Start with an agent" is open. Other places on the page open it too: "Try again". */
  picking: boolean;
  onPicking: (open: boolean) => void;
  onChange: (input: UpdateTaskInput) => Promise<boolean>;
  /** Marks it done, with the parts its subagents finished, and says so: "SAL-18 is approved" with `says`. */
  onDone: (says?: string) => Promise<void>;
}) {
  const { workspace } = useActiveWorkspace();
  const stop = useStopRun(workspace.id, task.id!);
  const [finishing, setFinishing] = useState(false);
  const finish = (says?: string) => {
    if (finishing) return;
    setFinishing(true);
    void onDone(says).finally(() => setFinishing(false));
  };
  const runId = task.running?.runId ?? null;
  const stopping = useTaskStopConfirm(runId, task.running?.agentName ?? "The agent", leads);
  if (runId) {
    if (!canChange && task.startedBy?.id !== me) return null;
    return (
      <>
        {/* ⌘. presses it wherever the cursor is on the page: the key stands on the button. */}
        <Button size="page" variant="outline" shortcut={STOP_SHORTCUT} loading={stop.isPending} onClick={() => stopping.request(() => stop.mutate(runId))}>
          <HugeiconsIcon icon={StopIcon} strokeWidth={2} data-icon="inline-start" />
          Stop
        </Button>
        {stopping.dialog}
      </>
    );
  }
  if (!canChange) return null;
  if (approvesDesign(task, me)) return <DesignAnswer taskId={task.id!} workspaceId={workspace.id} onChange={onChange} onApprove={() => finish(`${task.id} is approved`)} busy={finishing} />;
  if (awaitsReviewOf(task, me)) {
    return (
      <Button size="page" shortcut="mod+enter" loading={finishing} onClick={() => finish()}>
        Mark done
      </Button>
    );
  }
  if (!canStart(task)) return null;
  return (
    <AgentPicker
      task={task}
      place={place}
      open={picking}
      onOpenChange={onPicking}
      trigger={
        <Button size="page" shortcut="mod+enter">
          Start with an agent
        </Button>
      }
    />
  );
}
