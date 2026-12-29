import type { ReactNode } from "react";
import { FileTab, FileTabDot, FileTabs } from "@otterflo/ui/components/file-tabs";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { RunList, RunRow } from "@otterflo/ui/components/run-row";
import { Face } from "@otterflo/ui/components/face";
import { ListRow } from "@otterflo/ui/components/list-row";
import { Tag } from "@otterflo/ui/components/tag";
import { TaskCard } from "@otterflo/ui/components/task-card";
import { Tree, TreeAgentDot, TreeAgentWorking, TreeRow } from "@otterflo/ui/components/tree";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { Chat } from "@/lib/api/types";
import { applyRunEvents, emptyRunState, type RunState } from "@/features/chats/run-state";
import { parseRunEvent, type Run as ChatRun, type RunEvent } from "@/features/chats/run-types";
import { RunView } from "@/features/chats/run-view";
import { SessionPanelBody } from "@/features/chats/session/session-panel";
import { WorkRows } from "@/features/chats/work-line";
import { runPieces, turnSteps } from "@/features/chats/work-lines";
import { FileIcon } from "@/features/files/file-icon";
import { ChatRow as FilesChatRow } from "@/features/side-panel/chat-row";
import { runningSummary } from "@/features/runs/running";
import { AgentsAtWorkView } from "@/features/runs/running-popover";
import { emptyRunView, type RunView as TaskRunView } from "@/features/tasks/run-events";
import { cardsOf } from "@/features/tasks/run-facts";
import { TaskRun } from "@/features/tasks/task-run";
import type { Run as RunOnTask } from "@/features/tasks/types";
import { BoardPair, Specimen } from "./gallery-kit";

/*
 * Development only (`/dev/halftone`, registered only in dev builds): every place the halftone sea
 * says an agent is working, swapped in for the agent spinner, each working and waiting for the
 * person (the sea stays, its words turn amber), light and dark, with made-up runs. The design
 * canvas's frame loader and build are at `/dev/design-build`; the button for agents at work and its
 * list at `/dev/running`.
 */

const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();
const ALEX = { userId: "u-alex", name: "Alex Morgan" };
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
      <Specimen label="Steps: done, failed, running (the sea), waiting for you (the clock)">
        <Panel>
          <div className="flex flex-col gap-2">
            <WorkRows steps={turnSteps(runPieces(WORKING))} run={WORKING} viewerId={ALEX.userId} />
            <WorkRows steps={turnSteps(runPieces(WAITING)).slice(2)} run={WAITING} viewerId={ALEX.userId} />
          </div>
        </Panel>
      </Specimen>
      <Specimen label="A turn while it works, while it waits for you, and before it started">
        <Panel>
          <div className="flex flex-col gap-5">
            {[WORKING, WAITING, QUEUED].map((state) => (
              <RunView
                key={state.runId + state.status}
                runId={state.runId}
                state={state}
                replies={[]}
                fallbackAgent={CLAUDE}
                workspaceId="ws-gallery"
                viewerId={ALEX.userId}
                live={false}
                denyingId={null}
                onDenyingChange={noop}
                openPath={noop}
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
                agentName="Claude Code"
                model="Claude Opus 5.5"
                viewerId={ALEX.userId}
                covering={false}
                now={NOW}
                onClose={noop}
                onCopy={noop}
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
          <ul aria-label="Chats" className="flex flex-col gap-px">
            {CHATS.map((each, index) => (
              <FilesChatRow key={each.id} chat={each} selected={index === 1} working={each.activeRun?.status === "running"} time="9:12 AM" onOpen={noop} />
            ))}
          </ul>
        </div>
      </Specimen>
      <Specimen label="Chats in Files">
        <ul className="w-[260px] rounded-xl border border-border bg-sidebar p-2">
          {CHATS.map((each) => (
            <FilesChatRow key={each.id} chat={each} working={each.activeRun?.status === "running"} time="9:12 AM" onOpen={noop} />
          ))}
        </ul>
      </Specimen>
    </div>
  );
}

// Tasks ----------------------------------------------------------------------------------------------

const taskRun = (status: RunOnTask["status"]): RunOnTask => ({
  id: `task-run-${status}`,
  workspaceId: "ws-gallery",
  kind: "task",
  chatId: null,
  taskId: "MKT-12",
  agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" } as RunOnTask["agent"],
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

const liveOf = (run: RunOnTask, extra: Partial<TaskRunView>): TaskRunView => ({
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

const OTTERFLO = { face: <Face agent={{ harness: "otterflo", name: "Otterflo" }} size={20} aria-hidden />, name: "Otterflo" };
const OTTERFLO_28 = <Face agent={{ harness: "otterflo", name: "Otterflo" }} size={28} aria-hidden />;

function TasksBoard() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start gap-4">
        <Specimen label="Card: working">
          <TaskCard className="w-[208px]" title="Draft launch emails" working who={OTTERFLO} due={{ text: "Today", tone: "today" }} />
        </Specimen>
        <Specimen label="Card: waiting for you">
          <TaskCard className="w-[208px]" title="Send the test email" tag={{ tone: "amber", text: "Waiting for you" }} who={OTTERFLO} />
        </Specimen>
        <Specimen label="Card: waiting for someone else">
          <TaskCard className="w-[208px]" title="Clean up the partner list" tag={{ tone: "gray", text: "Waiting for Sam" }} who={OTTERFLO} />
        </Specimen>
      </div>
      <Specimen label="List rows: working, waiting for you, waiting for someone">
        <div className="@container/page w-[720px]">
          <ListRow title="Draft launch emails" working="Otterflo is working on this" note={["Otterflo for Alex Morgan", "MKT-12"]} />
          <ListRow title="Send the test email" picture={OTTERFLO_28} note={["Send a test email to alex@acme.example", "Otterflo for Alex Morgan", "MKT-14"]} tags={<Tag tone="amber">Waiting for you</Tag>} />
          <ListRow title="Clean up the partner list" picture={OTTERFLO_28} note={["Otterflo for Sam Taylor", "SAL-4"]} tags={<Tag tone="gray">Waiting for Sam</Tag>} />
        </div>
      </Specimen>
      <div className="flex flex-wrap items-start gap-4">
        {([["working", TASK_WORKING, LIVE_WORKING], ["waiting for you", TASK_WAITING, LIVE_WAITING]] as const).map(([label, run, view]) => (
          <Specimen key={label} label={`An agent on a task: ${label}`}>
            <div className="w-[604px]">
              <TaskRun why="going" run={run} view={view} cards={cardsOf(view, true, null)} me={ALEX.userId} workspaceId="ws-gallery" taskId="MKT-12" now={new Date(NOW)} />
            </div>
          </Specimen>
        ))}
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
  const file = <FileIcon name="emails.md" />;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start gap-6">
        <Specimen label="The list of open files while an agent writes one">
          <div className="w-[280px] rounded-xl border border-line-raised bg-popover p-1.5 shadow-popover">
            <FileTabs>
              {/* As files/editor/open-files-list.tsx draws it. */}
              <FileTab active icon={file} label="emails.md" signal={<HalftoneSea state="working" size="row" label="An agent is working on this" />} onClose={noop} />
              <FileTab icon={file} label="brief.md" signal={<FileTabDot />} onClose={noop} />
            </FileTabs>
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
      <Specimen label="Agents at work, in the workspace row: working, and one waits for you (amber)">
        <div className="flex items-end gap-4">
          {[runningSummary([]), { running: 3, waiting: 0 }, { running: 2, waiting: 1 }].map((summary, index) => (
            <div key={index} className="flex h-10 w-[70px] items-center justify-center rounded-lg bg-sidebar">
              <AgentsAtWorkView summary={summary} />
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
            <BoardPair id="shell" number="04" title="Statuses, files and agents at work" board={ShellBoard} />
          </div>
        </div>
      </div>
    </ActiveWorkspaceContext>
  );
}
