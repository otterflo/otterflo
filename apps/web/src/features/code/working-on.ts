import { toast } from "@otterflo/ui/components/sonner";
import { useRunsStore } from "@/features/chats/use-runs";
import { leadWaitLine, type RunningRow } from "@/features/runs/running";
import { useRunning } from "@/features/runs/use-running";
import { firstName } from "@/lib/storage/authors";

/** What a change came from, for someone who may open it. */
export interface CameFrom {
  chatId: string | null;
  taskId: string | null;
}

/** The runs at work on a change: those of the chat or the task it came from. */
export function runsOn<Row extends Pick<RunningRow, "target" | "status">>(rows: readonly Row[], from: CameFrom | null): Row[] {
  if (!from?.chatId && !from?.taskId) return [];
  return rows.filter(({ target }) => (from.chatId !== null && target.chatId === from.chatId) || (from.taskId !== null && target.taskId === from.taskId));
}

/** Whether it asked the reader something, and can't go on before they answer. Waiting for a free place isn't that. */
export const asksReader = (run: Pick<RunningRow, "waiting">): boolean => run.waiting?.kind === "approval";

/** The one to name on a page: the one that waits for the reader, else one at work, else one that hasn't started. */
export function runToShow<Row extends Pick<RunningRow, "target" | "status" | "waiting">>(rows: readonly Row[], from: CameFrom | null): Row | null {
  const on = runsOn(rows, from);
  return on.find(asksReader) ?? on.find((row) => row.status !== "queued") ?? on[0] ?? null;
}

export interface WorkWords {
  /** `asks`: it waits for the reader. `waits`: for someone or something else, so nothing goes on. */
  state: "working" | "waits" | "asks";
  text: string;
}

/** What a change's page says about an agent on it: "Otterflo is still working on this", what it asks the reader, or whom else it waits for. */
export function workWords(run: Pick<RunningRow, "agentName" | "status" | "waiting" | "startedBy" | "agents">, me: string): WorkWords {
  if (asksReader(run)) return { state: "asks", text: run.waiting!.label };
  // An agent asks the person it works for, and nobody else.
  if (run.status === "waiting_approval") return { state: "waits", text: `${run.agentName} waits for ${(run.startedBy.userId !== me && firstName(run.startedBy.name)) || "an answer"}` };
  if (run.status === "queued") return { state: "waits", text: run.waiting?.label || `${run.agentName} hasn't started on this yet` };
  const agents = leadWaitLine(run);
  if (agents) return { state: run.agents && run.agents.going > 0 ? "working" : "waits", text: agents };
  return { state: "working", text: `${run.agentName} is still working on this` };
}

/** An agent at work on a change right now, or null, and how to stop it. */
export function useWorkingOn(from: CameFrom | null): { run: RunningRow | null; stop: () => void } {
  const { rows } = useRunning();
  const store = useRunsStore();
  const run = runToShow(rows, from);
  return {
    run,
    stop: () => {
      if (!run) return;
      store.stop(run.id).catch((error: unknown) => toast.error("Couldn't stop the agent", { description: error instanceof Error ? error.message : undefined }));
    },
  };
}
