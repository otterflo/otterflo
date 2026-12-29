import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { BoardColumn } from "@otterflo/ui/components/task-board";
import { TaskCard } from "@otterflo/ui/components/task-card";
import { githubKeys } from "@/features/github/api";
import type { TaskBranch } from "@/features/github/types";
import { RunButton, SelectionBarView } from "./batch-bar";
import { runKeys, startedText, type RunGroup } from "./batch-runs";
import { ColumnMenu } from "./board-view";
import { RunGroupCard, SkippedReasons, TogetherLine } from "./run-groups";
import type { Run } from "./types";

/*
 * Development only (part of `/dev/github`): running several tasks at once, with made-up data, for
 * review and screenshots: selected cards, a column's Run all, the bar, the toast's skipped list, the
 * one line a page has for them, and a group of runs collapsed and open, with some picked to move.
 */

const WS = "dev-workspace";
const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const MAC = { where: "mac:m1", kind: "mac" as const, name: "Alex's MacBook Pro", billing: { model: "plan" as const, compute: "own" as const } };
const CLOUD = { where: "cloud", kind: "cloud" as const, name: "Otterflo cloud", billing: { model: "keys" as const, compute: "otterflo" as const } };

const TASKS: Array<[string, string]> = [
  ["ENG-12", "Add CSV export to orders"],
  ["ENG-14", "Fix the login redirect loop"],
  ["ENG-15", "Paginate the audit log"],
  ["ENG-18", "Show totals in the invoice footer"],
  ["ENG-19", "Retry webhooks with backoff"],
  ["ENG-21", "Dark mode for the settings page"],
  ["ENG-22", "Rename projects from the sidebar"],
  ["ENG-23", "Search by customer email"],
];

function run(index: number, overrides: Partial<Run>): Run {
  return {
    id: `run-${index}`,
    workspaceId: WS,
    kind: "task",
    chatId: null,
    taskId: TASKS[index]![0],
    agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
    model: { provider: "anthropic", id: "claude-opus-5-5" },
    startedBy: { userId: "u1", name: "Alex Morgan" },
    status: "running",
    mode: "accept_edits",
    budget: { maxCostCents: 500, maxMinutes: 30 },
    usage: { inputTokens: 0, outputTokens: 0, costCents: null },
    sandbox: null,
    summary: null,
    error: null,
    changedFiles: [],
    conflicts: [],
    contentHidden: false,
    createdAt: ago(6),
    startedAt: ago(6),
    finishedAt: null,
    location: index < 3 ? MAC : CLOUD,
    fallback: null,
    movedFrom: null,
    waiting: null,
    ...overrides,
  };
}

const RUNS: Run[] = [
  run(0, { status: "running" }),
  run(1, { status: "queued", waiting: { for: { where: MAC.where, name: MAC.name }, since: ago(2), reason: "not_taken", offers: [] } }),
  run(2, { status: "waiting_approval" }),
  run(3, { status: "finished", finishedAt: ago(1) }),
  run(4, { status: "running" }),
  run(5, { status: "running" }),
  run(6, { status: "failed", finishedAt: ago(2) }),
  run(7, { status: "finished", finishedAt: ago(1) }),
];

const GROUP: RunGroup = {
  id: "dev-group",
  startedAt: ago(6),
  entries: RUNS.map((each, index) => ({ runId: each.id, taskId: TASKS[index]![0], title: TASKS[index]![1] })),
  skipped: [],
};

const SKIPPED = [
  { key: "ENG-9", label: "ENG-9", title: "Upgrade the queue client", reason: "An agent is already working on this task." },
  { key: "ENG-11", label: "ENG-11", title: "Remove the old export", reason: "Your monthly budget for runs is used up." },
];

const branch = (taskId: string, number: number, state: "open" | "merged"): TaskBranch => ({
  mountId: "m1",
  repo: "acme/web",
  path: "/Development/web",
  branch: `otterflo/${taskId}`,
  baseBranch: "main",
  pushedSha: null,
  pushedAt: ago(3),
  pullRequest: { number, url: `https://github.com/acme/web/pull/${number}`, title: taskId, state, draft: false, headSha: null, mergedAt: null },
});

/** Puts the made-up runs and pull requests in the cache once, so the group reads them. */
function useSeed() {
  const queryClient = useQueryClient();
  useState(() => {
    for (const each of RUNS) queryClient.setQueryData(runKeys.run(WS, each.id), each);
    queryClient.setQueryData(githubKeys.taskBranches(WS, "ENG-15"), [branch("ENG-15", 491, "open")]);
    queryClient.setQueryData(githubKeys.taskBranches(WS, "ENG-18"), [branch("ENG-18", 488, "merged")]);
    return true;
  });
}

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section data-shot={id} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function RunGroupGallery() {
  useSeed();
  return (
    <>
      <Section id="board-selected" title="Running several: two cards selected, and a column's Run all">
        <BoardColumn status="todo" count={3} onAdd={() => undefined} actions={<ColumnMenu status="todo" runnable={3} onRunAll={() => undefined} />} className="w-[208px]">
          <TaskCard title={TASKS[0]![1]} who={null} selected />
          <TaskCard title={TASKS[1]![1]} who={null} selected />
          <TaskCard title={TASKS[2]![1]} who={null} />
        </BoardColumn>
      </Section>
      <Section id="selection-bar" title="Running several: the bar">
        <div className="flex flex-col items-center gap-3">
          <SelectionBarView count={3} onClear={() => undefined}>
            <RunButton />
          </SelectionBarView>
          <SelectionBarView count={24} onClear={() => undefined}>
            <RunButton />
          </SelectionBarView>
        </div>
      </Section>
      <Section id="started-toast" title="Running several: the toast, with why two were skipped">
        <div className="flex w-[356px] flex-col gap-1 rounded-lg border border-line-raised bg-popover p-3.5 shadow-lg">
          <span className="text-sm font-medium">{startedText({ started: RUNS.map((each) => ({ taskId: each.taskId!, run: each })), skipped: SKIPPED.map(({ key, reason }) => ({ taskId: key, reason })) })}</span>
          <SkippedReasons items={SKIPPED} initiallyOpen />
        </div>
      </Section>
      <Section id="group-line" title="Running several: the one line on a page of tasks, folded and open">
        <TogetherLine groups={[GROUP]} workspaceId={WS} workspaceName="Acme" />
        <TogetherLine groups={[GROUP]} workspaceId={WS} workspaceName="Acme" defaultOpen />
      </Section>
      <Section id="group-collapsed" title="Running several: one group">
        <RunGroupCard group={GROUP} workspaceId={WS} workspaceName="Acme" onDismiss={() => undefined} onMoved={() => undefined} />
      </Section>
      <Section id="group-open" title="Running several: the group opened (pick working or waiting runs to move them)">
        <RunGroupCard group={GROUP} workspaceId={WS} workspaceName="Acme" onDismiss={() => undefined} onMoved={() => undefined} defaultOpen defaultPicked={["run-0", "run-1"]} />
      </Section>
    </>
  );
}
