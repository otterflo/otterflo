import type { ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Button } from "@otterflo/ui/components/button";
import { FileTab, FileTabDot, FileTabs } from "@otterflo/ui/components/file-tabs";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { RunList, RunRow } from "@otterflo/ui/components/run-row";
import { SidebarMenu, SidebarProvider } from "@otterflo/ui/components/sidebar";
import { StatusBar, StatusBarGroup, StatusItem } from "@otterflo/ui/components/status-bar";
import { TaskCard } from "@otterflo/ui/components/task-card";
import { TaskList, TaskListRow } from "@otterflo/ui/components/task-list";
import { Tree, TreeAgentDot, TreeAgentWorking, TreeRow } from "@otterflo/ui/components/tree";
import { CloudSavingDone01Icon, File02Icon, HistoryIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { Chat } from "@/lib/api/types";
import { ChatRow } from "@/features/chats/activity";
import { HistoryItem } from "@/features/chats/chat-header";
import { applyRunEvents, emptyRunState, type RunState } from "@/features/chats/run-state";
import { parseRunEvent, type Run as ChatRun, type RunEvent } from "@/features/chats/run-types";
import { RunView } from "@/features/chats/run-view";
import { runSteps } from "@/features/chats/session/posts";
import { PostsRunBody } from "@/features/chats/session/posts-run";
import { SessionPanelBody } from "@/features/chats/session/session-panel";
import { ToolSteps } from "@/features/chats/tool-steps";
import { ChatRow as FilesChatRow } from "@/features/files/chats-section";
import { runningSummary } from "@/features/runs/running";
import { RunningItemView } from "@/features/runs/running-popover";
import { RunCard } from "@/features/tasks/run-card";
import { emptyRunView, type RunView as TaskRunView } from "@/features/tasks/run-events";
import type { Run as TaskRun } from "@/features/tasks/types";
import { AgentStatusView } from "@/shell/status-items";
import { BoardPair, Specimen } from "./gallery-kit";

/*
 * Development only (`/dev/halftone`, registered only in dev builds): every place the halftone sea
 * says an agent is working, swapped in for the orange spinner, each working and waiting for the
 * person (the sea stays, its words turn amber), light and dark, with made-up runs. The design
 * canvas's frame loader and build are at `/dev/design-build`; the Running item and its popover at
 * `/dev/running`.
 */

const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();
const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const OTTERFLO = { id: "otterflo", name: "Otterflo" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };
const noop = () => {};

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: ALEX.userId, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-gallery" },
  workspace: { id: "ws-gallery", name: "Acme", slug: "acme", role: "member" },
};

// Chat runs, from made-up events ----------------------------------------------------------------

const chatRun = (status: ChatRun["status"]): ChatRun => ({
  id: `run-${status}`,
  workspaceId: "ws-gallery",
  kind: "chat",
  chatId: "chat-1",
  taskId: null,
  agent: { ...CLAUDE, harness: "claude-code" },
  model: { provider: "anthropic", id: "claude-opus-5-5" },
  startedBy: ALEX,
  status,
  mode: "ask_before_changes",
  budget: { maxCostCents: 500, maxMinutes: 30 },
  usage: { inputTokens: 12_400, outputTokens: 1_800, costCents: 4 },
  sandbox: null,
  summary: null,
  error: null,
  changedFiles: [],
  conflicts: [],
  contentHidden: false,
  createdAt: ago(42),
  startedAt: ago(41),
  finishedAt: null,
});

function stateOf(run: ChatRun, raw: Array<[string, Record<string, unknown>]>): RunState {
  const events = raw.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })).filter((event): event is RunEvent => event !== null);
  return applyRunEvents({ ...emptyRunState(run.id), run, status: run.status }, events);
}

const approval = (title: string, tool: string) => ({
  id: "ap-1",
  runId: "run-running",
  tool,
  title,
  details: "Claude Code wants to save a file in /Sales.",
  input: {},
  requestedFor: ALEX,
  createdAt: ago(8),
  status: "pending",
});

const STEPS: Array<[string, Record<string, unknown>]> = [
  ["run.started", { run: chatRun("running") }],
  ["step.started", { stepId: "s1", tool: { name: "search", server: "otterflo" }, title: "Search the workspace for the Q4 pipeline" }],
  ["step.finished", { stepId: "s1", status: "ok", summary: "3 files" }],
  ["step.started", { stepId: "s2", tool: { name: "query_source", server: "otterflo" }, title: "Query Sales pipeline" }],
  ["step.finished", { stepId: "s2", status: "error", summary: "The connection timed out" }],
  ["step.started", { stepId: "s3", tool: { name: "read_file", server: "otterflo" }, title: "Read q4-pipeline.md" }],
];
const STARTED = stateOf(chatRun("running"), [["run.started", { run: chatRun("running") }]]);
const WORKING = stateOf(chatRun("running"), STEPS);
const WAITING = stateOf(chatRun("running"), [
  ...STEPS,
  ["step.finished", { stepId: "s3", status: "ok", summary: "84 lines" }],
  ["step.started", { stepId: "s4", tool: { name: "write_file", server: "otterflo" }, title: "Save pipeline-summary.md" }],
  ["approval.requested", { approval: approval("Save pipeline-summary.md", "write_file") }],
]);
const QUEUED = stateOf(chatRun("queued"), []);

function Panel({ children, width = 520 }: { children: ReactNode; width?: number }) {
  return (
    <div className="rounded-xl border border-border bg-background p-3" style={{ width }}>
      {children}
    </div>
  );
}

function ChatBoard() {
  return (
    <div className="flex flex-col gap-6">
      <Specimen label="The run before its first step: its otter word">
        <Panel>
          <RunView
            runId={STARTED.runId}
            state={STARTED}
            replies={[]}
            fallbackAgent={CLAUDE}
            workspaceId="ws-gallery"
            viewerId={ALEX.userId}
            live={false}
            denyingId={null}
            onDenyingChange={noop}
            openPath={noop}
          />
        </Panel>
      </Specimen>
      <Specimen label="Tool steps: done, failed, running (the sea), waiting for you (the clock)">
        <Panel>
          <div className="flex flex-col gap-2">
            <ToolSteps steps={runSteps(WORKING)} run={WORKING} viewerId={ALEX.userId} />
            <ToolSteps steps={runSteps(WAITING).slice(2)} run={WAITING} viewerId={ALEX.userId} />
          </div>
        </Panel>
      </Specimen>
      <Specimen label="Posts: the live line while it works, waits for you, and is queued">
        <Panel>
          <div className="flex flex-col gap-5">
            {[WORKING, WAITING, QUEUED].map((state) => (
              <PostsRunBody
                key={state.runId + state.status}
                run={state}
                posts={[]}
                agent={CLAUDE}
                agentName="Claude Code"
                person={ALEX}
                viewerId={ALEX.userId}
                live={false}
                now={NOW}
                open={false}
                modelName="Claude Opus 5.5"
                onToggleSession={noop}
                onOpenSession={noop}
                openPath={noop}
                approvalCard={() => null}
              />
            ))}
          </div>
        </Panel>
      </Specimen>
      <Specimen label="The steps beside the chat: its otter word, a running step; Waiting, in amber">
        <div className="flex gap-3">
          {[WORKING, WAITING].map((state) => (
            <div key={state.status} className="flex h-[300px] w-[300px] overflow-hidden rounded-xl border border-border">
              <SessionPanelBody
                run={state}
                agent={CLAUDE}
                agentName="Claude Code"
                model="Claude Opus 5.5"
                viewerId={ALEX.userId}
                covering={false}
                now={NOW}
                onClose={noop}
                onCopy={noop}
                openPath={noop}
              />
            </div>
          ))}
        </div>
      </Specimen>
    </div>
  );
}

// Chat lists ---------------------------------------------------------------------------------------

// The lists say how long ago from the real clock.
const before = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
const chat = (id: string, title: string, status: "queued" | "running" | "waiting_approval" | null, updated = 60): Chat => ({
  id,
  workspaceId: "ws-gallery",
  title,
  createdBy: ALEX.userId,
  activeRun: status ? { id: `run-${id}`, status } : null,
  createdAt: before(3600),
  updatedAt: before(updated),
});
const CHATS = [
  chat("c-1", "Summarize Q4 pipeline", "waiting_approval", 30),
  chat("c-2", "Find 10 social media videos", "running", 12),
  chat("c-3", "Clean up the partner list", "queued", 5),
  chat("c-4", "Spring launch brief", null, 3 * 3600),
];

function ListsBoard() {
  return (
    <div className="flex flex-wrap items-start gap-6">
      <Specimen label="The Chats side panel">
        <div className="w-[260px] rounded-xl border border-border bg-sidebar p-2">
          <SidebarProvider className="min-h-0">
            <SidebarMenu aria-label="Chats">
              {CHATS.map((each, index) => (
                <ChatRow key={each.id} chat={each} active={index === 1} />
              ))}
            </SidebarMenu>
          </SidebarProvider>
        </div>
      </Specimen>
      <Specimen label="Chats in Files">
        <ul className="w-[260px] rounded-xl border border-border bg-sidebar p-2">
          {CHATS.map((each) => (
            <FilesChatRow key={each.id} chat={each} selected={false} onOpen={noop} />
          ))}
        </ul>
      </Specimen>
      <Specimen label="The chat header's history">
        <div className="h-[230px] w-[300px]">
          <DropdownMenu open modal={false}>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Chat history" />}>
              <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Recent chats</DropdownMenuLabel>
                {CHATS.map((each) => (
                  <HistoryItem key={each.id} chat={each} current={false} onOpen={noop} />
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </Specimen>
    </div>
  );
}

// Tasks ----------------------------------------------------------------------------------------------

const taskRun = (status: TaskRun["status"]): TaskRun => ({
  id: `task-run-${status}`,
  workspaceId: "ws-gallery",
  kind: "task",
  chatId: null,
  taskId: "MKT-12",
  agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" } as TaskRun["agent"],
  model: { provider: "anthropic", id: "claude-opus-5-5" },
  startedBy: ALEX,
  status,
  mode: "accept_edits",
  budget: { maxCostCents: 300, maxMinutes: 30 },
  usage: { inputTokens: 40_000, outputTokens: 6_000, costCents: 38 },
  sandbox: { kind: "hosted" },
  summary: null,
  error: null,
  changedFiles: [],
  conflicts: [],
  contentHidden: false,
  createdAt: ago(4 * 60),
  startedAt: ago(4 * 60),
  finishedAt: null,
});

const liveOf = (run: TaskRun, extra: Partial<TaskRunView>): TaskRunView => ({
  ...emptyRunView,
  status: run.status,
  run,
  lastSeq: 6,
  steps: [
    { stepId: "t1", title: "Read the spring launch brief", tool: { name: "read_file", server: "otterflo" }, status: "ok", summary: null },
    { stepId: "t2", title: "Draft emails.md", tool: { name: "write_file", server: "otterflo" }, status: "ok", summary: null },
  ],
  ...extra,
});
const TASK_WORKING = taskRun("running");
const TASK_WAITING = taskRun("waiting_approval");
const LIVE_WORKING = liveOf(TASK_WORKING, {
  steps: [
    ...liveOf(TASK_WORKING, {}).steps,
    { stepId: "t3", title: "Check the links in emails.md", tool: { name: "web_fetch", server: "otterflo" }, status: "running", summary: null },
  ],
});
const LIVE_WAITING = liveOf(TASK_WAITING, {
  approvals: [{ ...approval("Send a test email to alex@acme.example", "send_email"), runId: TASK_WAITING.id, details: "", status: "pending", decision: null, message: null, decidedAt: null, expiresAt: null, resolved: null } as TaskRunView["approvals"][number]],
});

function TasksBoard() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start gap-4">
        <Specimen label="Card: working">
          <TaskCard className="w-[260px]" title="Draft launch emails" taskId="MKT-12" due="Dec 5" running={{ agentName: "Claude Code", startedFor: "Alex", elapsed: "4m" }} />
        </Specimen>
        <Specimen label="Card: waiting for a person">
          <TaskCard className="w-[260px]" title="Send the test email" taskId="MKT-14" due="Dec 5" running={{ agentName: "Claude Code", startedFor: "Alex", elapsed: "9m", waiting: true }} />
        </Specimen>
        <Specimen label="Card: in review (unchanged)">
          <TaskCard className="w-[260px]" title="Write the release notes for 0.9" taskId="PRO-7" review={{ reviewer: "Alex", changes: "2 files" }} />
        </Specimen>
      </div>
      <Specimen label="List rows: working, waiting for you, waiting for someone">
        <TaskList className="w-[720px]">
          <TaskListRow title="Draft launch emails" taskId="MKT-12" status="in_progress" running={{ agentName: "Claude Code", startedFor: "Alex" }} />
          <TaskListRow title="Send the test email" taskId="MKT-14" status="in_progress" running={{ agentName: "Claude Code", startedFor: "Alex", waiting: true, label: "Waiting for you · test email" }} />
          <TaskListRow title="Clean up the partner list" taskId="SAL-4" status="in_progress" running={{ agentName: "Codex", startedFor: "Sam", waiting: true }} />
        </TaskList>
      </Specimen>
      <div className="flex flex-wrap items-start gap-4">
        <Specimen label="The run in a task: working">
          <div className="w-[420px]">
            <RunCard run={TASK_WORKING} live={LIVE_WORKING} me={ALEX.userId} now={new Date(NOW)} />
          </div>
        </Specimen>
        <Specimen label="The run in a task: waiting for you">
          <div className="w-[420px]">
            <RunCard run={TASK_WAITING} live={LIVE_WAITING} me={ALEX.userId} now={new Date(NOW)} />
          </div>
        </Specimen>
      </div>
      <Specimen label="Run rows (activity, My tasks, a runner's runs)">
        <RunList className="w-[720px]">
          <RunRow agentName="Claude Code" startedFor="Alex" status="running" activity="Writing the reminder email" meta="4 min" />
          <RunRow agentName="Claude Code" startedFor="Alex" status="waiting_approval" activity="Asks to send a test email" meta="Paused" />
          <RunRow agentName="Codex" startedFor="Sam" status="finished" activity="Finished · 3 files changed" meta="6 min · $0.74" />
        </RunList>
      </Specimen>
    </div>
  );
}

// The shell and files ----------------------------------------------------------------------------------

function ShellBoard() {
  const file = <HugeiconsIcon icon={File02Icon} strokeWidth={1.5} />;
  return (
    <div className="flex flex-col gap-6">
      <Specimen label="The status bar: working, then waiting for you (amber, as in the Running list)">
        <div className="flex w-[640px] flex-col gap-2">
          {[
            [{ agent: CLAUDE, userId: ALEX.userId, userName: ALEX.name, runId: "r-1" }],
            [
              { agent: CLAUDE, userId: ALEX.userId, userName: ALEX.name, runId: "r-1", waiting: true },
              { agent: OTTERFLO, userId: SAM.userId, userName: SAM.name, runId: "r-2" },
            ],
          ].map((agents, index) => (
            <div key={index} className="overflow-hidden rounded-md border border-border">
              <StatusBar>
                <StatusBarGroup>
                  <StatusItem>
                    <HugeiconsIcon icon={CloudSavingDone01Icon} strokeWidth={1.75} />
                    All files synced
                  </StatusItem>
                </StatusBarGroup>
                <StatusBarGroup>
                  <AgentStatusView agents={agents} viewerId={ALEX.userId} onOpenInbox={noop} />
                </StatusBarGroup>
              </StatusBar>
            </div>
          ))}
        </div>
      </Specimen>
      <div className="flex flex-wrap items-start gap-6">
        <Specimen label="An editor tab while an agent writes the file">
          <div className="w-[420px] overflow-hidden rounded-xl border border-border bg-background">
            <FileTabs>
              {/* As editor-panel.tsx draws it. */}
              <FileTab active icon={file} label="emails.md" signal={<HalftoneSea state="working" size="row" label="An agent is working on this" />} onClose={noop} />
              <FileTab icon={file} label="brief.md" signal={<FileTabDot variant="agent" />} onClose={noop} />
            </FileTabs>
            <div className="h-10" />
          </div>
        </Specimen>
        <Specimen label="The file tree">
          <div className="w-[260px] rounded-xl border border-border bg-sidebar p-2">
            <Tree aria-label="Files">
              <TreeRow depth={0} icon={file} trailing={<TreeAgentWorking />}>
                emails.md
              </TreeRow>
              <TreeRow depth={0} icon={file} trailing={<TreeAgentDot />}>
                subject lines.md
              </TreeRow>
              <TreeRow depth={0} icon={file}>
                brief.md
              </TreeRow>
            </Tree>
          </div>
        </Specimen>
      </div>
      <Specimen label="The Running item: quiet, working (one badge), waiting for you (amber)">
        <div className="flex items-end gap-4">
          {[runningSummary([]), { running: 3, waiting: 0, toReview: 2 }, { running: 2, waiting: 1, toReview: 0 }].map((summary, index) => (
            <div key={index} className="flex w-[60px] justify-center rounded-lg bg-sidebar py-2">
              <RunningItemView summary={summary} />
            </div>
          ))}
        </div>
      </Specimen>
    </div>
  );
}

export function HalftoneGallery() {
  return (
    <ActiveWorkspaceContext value={ACTIVE}>
      <div className="min-h-svh bg-muted/40 px-8 py-8">
        <div className="mx-auto flex max-w-[1600px] flex-col gap-10">
          <h1 className="text-lg font-semibold">The halftone sea: every place an agent is working</h1>
          <div data-shot="chat">
            <BoardPair id="chat" number="01" title="In a chat: the run, its steps, the live line" board={ChatBoard} />
          </div>
          <div data-shot="lists">
            <BoardPair id="lists" number="02" title="Chat lists" board={ListsBoard} />
          </div>
          <div data-shot="tasks">
            <BoardPair id="tasks" number="03" title="Tasks: cards, rows, the run in a task" board={TasksBoard} />
          </div>
          <div data-shot="shell">
            <BoardPair id="shell" number="04" title="The status bar, files and the Running item" board={ShellBoard} />
          </div>
        </div>
      </div>
    </ActiveWorkspaceContext>
  );
}
