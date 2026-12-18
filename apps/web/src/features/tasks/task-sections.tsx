import { useMemo } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { Folder01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { agentDisplayName } from "@/lib/agents";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { descendantIds, nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { DesignReview } from "@/features/design/review/design-review";
import { TaskCodeCard } from "@/features/github/task-code";
import type { RunView } from "./run-events";
import { SummaryText } from "@/features/runs/summary-text";
import { canManageWorkspace } from "@/features/settings/permissions";
import { AgentsItStarted } from "@/features/swarms/task-lines";
import { firstName, folderLabel, plural, timeAgo } from "./format";
import { ReviewSection } from "./review-section";
import { AgentTile } from "./task-bits";
import { TaskDesigns } from "./task-designs";
import type { Run, Task } from "./types";

/*
 * What belongs to the task itself, on its page wherever it opens (features/files/editor/task-file-body.tsx:
 * a tab in Home, the task's page in Tasks): an agent's finished work waiting for review, above the
 * description, then under it the agents a lead started, the code it changed, a design request's
 * design, the designs it points at and the folder agents work in. What needs Tasks' header (the
 * agent picker: Start, Stop, try again) stays in Tasks (features/tasks/task-page.tsx).
 */

/** The run whose work waits for review (W18): the newest, finished, on a task In review with nothing running. */
export function reviewRunOf(task: Pick<Task, "status" | "running">, latest: Run | null | undefined): Run | null {
  return task.status === "in_review" && !task.running && latest?.status === "finished" ? latest : null;
}

/** An agent's work in review (W18), above the description: who finished and what they say they did, Keep or Mark done, then what was asked. */
export function TaskRunReview({ run, now, onMarkDone, marking }: { run: Run; now: Date; onMarkDone: () => Promise<boolean>; marking: boolean }) {
  return (
    <>
      <RunSummary run={run} now={now} />
      <ReviewSection run={run} onMarkDone={onMarkDone} marking={marking} />
      <span className="pt-2 text-xs font-medium text-muted-foreground">What was asked</span>
    </>
  );
}

/**
 * Under the description: the agents a lead started, the code the task changed, a design request's
 * design, the designs it points at, and the folder agents work in (its project's, or its
 * teamspace's; left out while its work waits for review).
 */
export function TaskOwnParts({ task, live, folderPath, reviewing }: { task: Task; live: RunView | null; folderPath: string | null; reviewing: boolean }) {
  const { me, workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const tree = useTreeState();
  // The folder opens where the person is (shell/open-item.ts): in Files' tree.
  const openFolder = (path: string) => {
    const node = nodeAtPath(tree, path);
    if (node) opener.openNode(node.id);
  };
  return (
    <>
      {/* A task lead's agents: their tasks with their states (features/swarms). */}
      <AgentsItStarted task={task} />

      {/* Code the task changed (W115a, W115b): its branch, pull request and checks. */}
      <TaskCodeCard
        workspaceId={workspace.id}
        taskId={task.id!}
        live={live}
        canChangeWatch={canManageWorkspace(workspace.role) || (task.startedBy?.type === "user" && task.startedBy.id === me.user.id)}
      />

      {/* A design request (W109): its design and "Before you approve". */}
      <DesignReview task={task} />

      {/* The designs the task points at (board 3RXY-0): they stay where they are, never inside the task. */}
      <TaskDesigns task={task} folderPath={folderPath} canEdit={Boolean(task.id)} />

      {!reviewing && folderPath ? <WritesTo path={folderPath} onOpen={() => openFolder(folderPath)} /> : null}
    </>
  );
}

/** Who finished, when, and what they say they did (W18). */
function RunSummary({ run, now }: { run: Run; now: Date }) {
  return (
    <div className="flex w-full max-w-[640px] flex-col gap-2">
      <div className="flex items-center gap-2">
        <AgentTile size="sm" />
        <span className="text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">{agentDisplayName(run.agent)}</span> for {firstName(run.startedBy.name)} · finished{" "}
          {timeAgo(run.finishedAt, now)}
        </span>
      </div>
      {run.summary ? (
        <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">
          <SummaryText text={run.summary} />
        </p>
      ) : null}
    </div>
  );
}

/** Where agents write (W16): the folder a run works in, the project's or the team's. */
function WritesTo({ path, onOpen }: { path: string; onOpen: () => void }) {
  const tree = useTreeState();
  const node = nodeAtPath(tree, path);
  const files = useMemo(
    () => (node ? descendantIds(tree, node.id).filter((id) => tree.nodes.get(id)?.kind === "file").length : 0),
    [tree, node],
  );
  return (
    <div className="flex max-w-[600px] flex-col gap-2 pt-2">
      <span className="text-xs font-medium text-muted-foreground">Agents work in</span>
      <button
        type="button"
        onClick={onOpen}
        disabled={!node}
        className="flex h-11 items-center gap-2.5 rounded-lg border border-border pr-3 pl-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:border-border-focus"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted">
          <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} aria-hidden className="size-4 text-foreground" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{node?.name ?? folderLabel(path)}</span>
          <span className="truncate text-xs text-muted-foreground">
            {folderLabel(path)} · {node ? (files === 0 ? "empty" : plural(files, "file", "files")) : "not found"}
          </span>
        </span>
        <span className="shrink-0 text-xs font-medium text-link">Open</span>
      </button>
    </div>
  );
}

// --- the task page's tabs (contracts/git-changes.md, G2) -------------------------------------------

export type TaskPageTab = "overview" | "code" | "activity";

/**
 * Overview / Code / Activity under a task's title (board G2): Code counts the branch's files. A
 * 2px blue line under the open tab; every label keeps its weight.
 */
export function TaskPageTabs({ value, onChange, codeCount }: { value: TaskPageTab; onChange: (tab: TaskPageTab) => void; codeCount: number | null }) {
  const tabs: Array<{ value: TaskPageTab; label: string }> = [
    { value: "overview", label: "Overview" },
    { value: "code", label: "Code" },
    { value: "activity", label: "Activity" },
  ];
  return (
    <div role="tablist" aria-label="Task" className="flex h-9 shrink-0 items-end gap-5 border-b border-border px-6">
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(tab.value)}
            className={cn(
              "flex h-9 items-center gap-1.5 border-b-2 text-sm font-medium outline-none",
              selected ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground focus-visible:text-foreground",
            )}
          >
            {tab.label}
            {tab.value === "code" && codeCount !== null ? (
              <span className="flex h-[18px] items-center rounded-[9px] bg-accent px-1.5 text-[12px] leading-4 font-medium text-muted-foreground">{codeCount.toLocaleString("en-US")}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
