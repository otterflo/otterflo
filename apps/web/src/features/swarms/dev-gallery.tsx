import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { FactList } from "@otterflo/ui/components/fact-list";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { GitMergeIcon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { BoardPair, Group } from "@/routes/dev/gallery-kit";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { Markdown } from "@/lib/markdown";
import { ApprovalCard } from "@/features/chats/approval-card";
import type { Approval, ApprovalDecision } from "@/features/chats/run-types";
import { taskBranchesQuery } from "@/features/github/api";
import { agentNameOf } from "@/features/inbox/item-line";
import { TaskActivity } from "@/features/tasks/task-activity";
import { TaskFacts } from "@/features/tasks/task-facts";
import { TASK_COLUMN } from "@/features/tasks/task-layout";
import type { ActivityItem, Project, Run, TaskSummary } from "@/features/tasks/types";
import { leadRunQuery } from "./api";
import { Reports } from "./agent-row";
import { AgentsCardView, type AgentsCardViewProps, type PoolNumbers } from "./agents-card";
import { parseActiveRuns } from "@/features/runs/api";
import { runningRow, runningSummary } from "@/features/runs/running";
import { RunningMark, RunningRowView } from "@/features/runs/running-popover";
import { agentWho, authorWithLead, leadStartLine } from "./activity";
import { FollowUpNote } from "./follow-up-note";
import { AgentsNoticePlanner } from "./notify";
import { hiddenReportsText, leadReports } from "./reports";
import type { Message } from "@/lib/api/types";
import { AgentsTreeView } from "./agents-tree";
import { DecisionCard, DecisionOutcomeRow } from "./decision-card";
import {
  ALEX,
  ASK_PERSON,
  AT,
  ASK_TO_MERGE,
  ASK_TO_MERGE_BLOCKED,
  DONE,
  EVERY_STATE,
  FAILED,
  HIDDEN,
  IN_FLIGHT,
  INBOX_CARDS,
  LEAD_RUN,
  NEEDS_YOU,
  QUEUED,
  READY,
  SAM,
  START_CARD,
  START_CARD_PRIVATE,
  THREE,
  WORKING,
} from "./fixtures";
import { inFlightSections, leadGroups } from "./group";
import { InFlightView } from "./in-flight-page";
import { agentsLine, mergeAllLine } from "./inbox-line";
import { AskedCardsView } from "./inbox-view";
import { parseInFlightRaw, readStartCard } from "./parse";
import { AgentsItMayStartView } from "./routine-field";
import { HelpersSettingsView } from "./settings-section";
import { StartAgentsView } from "./start-card";
import { StopConfirmList } from "./stop-confirm";
import { AgentsItStartedView, StartedFromView } from "./task-lines";
import { HELPERS_DEFAULTS } from "./types";
import { leadGroupTitle, standingWord, treeCostLine } from "./words";

/*
 * Development only (`/dev/agents`): subagents in every state, with made-up data,
 * for review and screenshots. The screens themselves run against the API.
 */

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: ALEX.userId, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-gallery" },
  workspace: { id: "ws-gallery", name: "Acme", slug: "acme", role: "member" },
};

const logoFor = (agentId: string) => (agentId ? { id: agentId } : null);
const POOL: PoolNumbers = { spentCents: 140, maxCostCents: 500, spentMinutes: 22, maxMinutes: 60 };
const noop = () => undefined;
const person = { name: ALEX.name, isViewer: true };

/** The card, opened or closed by hand. */
function CardState({ start = true, ...props }: Omit<AgentsCardViewProps, "open" | "onToggle"> & { start?: boolean }) {
  const [open, setOpen] = useState(start);
  return <AgentsCardView {...props} open={open} onToggle={() => setOpen((now) => !now)} />;
}

const PLAN = { path: "/Engineering/plans/Pricing page.md", onOpen: noop };

function CardBoard() {
  return (
    <div className="flex flex-col gap-6">
      <Group title="Closed" note="At work, all waiting for somebody else, all ended">
        <div className="flex max-w-[360px] flex-col gap-2">
          <CardState leadAgent="Claude Code" rows={[READY, WORKING, QUEUED]} person={person} pool={POOL} start={false} />
          <CardState leadAgent="Claude Code" rows={THREE} person={person} pool={POOL} start={false} />
          <CardState leadAgent="Claude Code" rows={[READY, NEEDS_YOU]} person={{ name: ALEX.name, isViewer: false }} pool={POOL} start={false} />
          <CardState leadAgent="Claude Code" rows={[READY, DONE, FAILED]} person={person} pool={POOL} start={false} />
        </div>
      </Group>
      <Group title="One waits for the reader" note="It opens by itself; Stop all while one goes">
        <div className="max-w-[360px]">
          <CardState leadAgent="Claude Code" rows={THREE} person={person} pool={POOL} onStopAll={noop} />
        </div>
      </Group>
      <Group title="Every state" note="A row the reader can't see says only its team">
        <CardState leadAgent="Claude Code" rows={EVERY_STATE} person={person} pool={POOL} tasks={new Map([["DEV-15", "in_review"]])} plan={PLAN} finish={{ count: 4, busy: false, onFinish: noop }} onStopAll={noop} />
      </Group>
      <Group title="Seen by a teammate" note="Waiting for Alex is quiet">
        <div className="max-w-[360px]">
          <CardState leadAgent="OpenCode" rows={[WORKING, NEEDS_YOU, HIDDEN]} person={{ name: ALEX.name, isViewer: false }} pool={null} />
        </div>
      </Group>
    </div>
  );
}

function StartBoard() {
  const card = readStartCard(START_CARD)!;
  const always = readStartCard(START_CARD_PRIVATE)!;
  return (
    <div className="flex flex-col gap-6">
      <Group title="Start 3 subagents?" note="Each run as a row, the estimate, from this run's budget">
        <StartAgentsView card={card} workspaceName="Acme" logoFor={logoFor} />
      </Group>
      <Group title="A start that always asks" note="On the person's plan, from a chat that used what Sales can't open">
        <StartAgentsView card={always} workspaceName="Acme" logoFor={logoFor} />
      </Group>
    </div>
  );
}

function DecisionBoard() {
  const [deciding, setDeciding] = useState<ApprovalDecision | undefined>(undefined);
  const decide = (decision: ApprovalDecision) => setDeciding(decision);
  const answered = (approval: Approval, patch: Partial<Approval>): Approval => ({ ...approval, ...patch });
  return (
    <div className="flex flex-col gap-6">
      <Group title="ask_person" note="Options, Other, an image">
        <DecisionCard approval={ASK_PERSON} agent={{ id: "claude-code" }} agentName="Claude Code" viewerId={ALEX.userId} deciding={deciding} onDecide={decide} />
      </Group>
      <Group title="ask_to_merge" note="Checks, files and lines; Merge and Not yet">
        <DecisionCard approval={ASK_TO_MERGE} agent={{ id: "opencode" }} agentName="OpenCode" viewerId={ALEX.userId} deciding={undefined} onDecide={noop} />
        <DecisionCard approval={ASK_TO_MERGE_BLOCKED} agent={{ id: "opencode" }} agentName="OpenCode" viewerId={ALEX.userId} deciding={undefined} onDecide={noop} />
      </Group>
      <Group title="Folded" note="What was chosen; merged or closed elsewhere">
        <DecisionOutcomeRow approval={answered(ASK_PERSON, { status: "allowed", decision: "allow_once", message: "Simple pricing for every team" })} by={ALEX} viewerId={ALEX.userId} />
        <DecisionOutcomeRow approval={answered(ASK_TO_MERGE, { status: "allowed", decision: "allow_once" })} by={ALEX} viewerId={ALEX.userId} />
        <DecisionOutcomeRow approval={answered(ASK_TO_MERGE, { pullRequest: { title: "Annual plan toggle", state: "closed" } })} by={null} viewerId={ALEX.userId} />
        <DecisionOutcomeRow approval={answered(ASK_TO_MERGE, { status: "denied", decision: "deny" })} by={ALEX} viewerId={ALEX.userId} />
      </Group>
    </div>
  );
}

function PanelBoard() {
  const [shown, setShown] = useState("run-lead");
  return (
    <div className="flex flex-col gap-6">
      <Group title="The tree in the session panel" note="Picking a subagent shows its session">
        <div className="w-80">
          <AgentsTreeView lead={{ runId: "run-lead", agentName: "Claude Code", detail: "Waiting for 2 of 3 subagents", mark: <WorkingDots label="" /> }} person={person} rows={[...THREE, FAILED, QUEUED, HIDDEN]} shownRunId={shown} onPick={setShown} />
        </div>
      </Group>
      <Group title="The stop confirm's list" note="Stop Claude Code and the 2 subagents it started?">
        <StopConfirmList rows={THREE.filter((row) => row.state !== "finished")} person={person} />
      </Group>
    </div>
  );
}

const helperTask = (id: string, title: string, overrides: Partial<TaskSummary> = {}): TaskSummary => ({
  id,
  title,
  status: "in_progress",
  priority: null,
  assignee: null,
  labels: [],
  due: null,
  rank: null,
  teamId: "t-eng",
  projectId: null,
  path: `/Engineering/Tasks/${id} ${title}.md`,
  updatedAt: "2026-12-06T10:00:00.000Z",
  error: null,
  running: null,
  lastRun: null,
  ...overrides,
});

function TaskBoard() {
  return (
    <div className="flex flex-col gap-6">
      <Group title="Where a subagent's task came from" note="In More, under its title: the lead's task or chat, then the lead's agent and state">
        <div className="w-[340px] rounded-lg border border-line-raised bg-popover px-4 py-3.5">
          <FactList
            rows={[
              {
                label: "Started from",
                value: (
                  <StartedFromView
                    of={{ runId: "run-lead", leadAgent: "Claude Code", leadTaskId: "DEV-12", startedFor: ALEX.name, parent: { id: "DEV-12", title: "Rebuild the pricing page" } }}
                    leadState="Waiting for its subagents"
                  />
                ),
              },
              { label: "Started from", value: <StartedFromView of={{ runId: "run-chat", leadAgent: "Claude Code", leadTaskId: null, startedFor: ALEX.name, parent: null }} leadState="Done" /> },
            ]}
          />
        </div>
      </Group>
      <Group title="Subagents it started" note="On a task lead's page">
        <AgentsItStartedView
          me={ALEX.userId}
          tasks={[
            helperTask("DEV-13", "Pricing table component", { running: { runId: "r-13", agentName: "OpenCode", startedFor: ALEX.name, startedAt: "2026-12-06T10:00:00.000Z" }, lastRun: { status: "running", changedFiles: 0 } }),
            helperTask("DEV-14", "Plan comparison copy", { startedBy: { type: "user", id: ALEX.userId, name: ALEX.name }, running: { runId: "r-14", agentName: "Claude Code", startedFor: ALEX.name, startedAt: "2026-12-06T10:00:00.000Z" }, lastRun: { status: "waiting_approval", changedFiles: 0 } }),
            helperTask("DEV-15", "Check prices against Stripe", { status: "in_review", lastRun: { status: "finished", changedFiles: 3 } }),
            helperTask("DEV-19", "Currency formatting", { status: "done", lastRun: { status: "finished", changedFiles: 2 } }),
          ]}
        />
      </Group>
    </div>
  );
}

const CLAUDE = { id: "claude-code", name: "Claude Code" };
const OPENCODE = { id: "opencode", name: "OpenCode" };
const minutesFromAt = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000).toISOString();

const PRICING: Project = {
  id: "p-pricing",
  teamId: "t-eng",
  name: "Pricing page",
  status: "in_progress",
  lead: null,
  targetDate: null,
  path: "/Engineering/Pricing page",
  nodeId: null,
  progress: { done: 1, total: 4 },
  error: null,
};

/** DEV-13, an agent's task: Claude Code started OpenCode on it while working on DEV-12. */
const AGENT_TASK = {
  ...helperTask("DEV-13", "Pricing table component", {
    status: "in_review",
    priority: "high",
    assignee: { type: "agent", id: OPENCODE.id, name: OPENCODE.name },
    labels: ["pricing"],
    due: "2026-12-12",
    projectId: PRICING.id,
    lastRun: { status: "finished", changedFiles: 2 },
    createdAt: minutesFromAt(-40),
    createdBy: { ...ALEX, agent: CLAUDE },
  }),
  parent: { id: "DEV-12", title: "Rebuild the pricing page" },
  helperOf: { runId: "run-13", leadAgent: CLAUDE, leadTaskId: "DEV-12", startedFor: ALEX.name },
};

const AGENT_RUN: Run = {
  id: "run-13",
  workspaceId: ACTIVE.workspace.id,
  kind: "task",
  chatId: null,
  taskId: "DEV-13",
  agent: { ...OPENCODE, harness: "opencode" },
  model: { provider: "anthropic", id: "claude-sonnet" },
  startedBy: ALEX,
  status: "finished",
  mode: "accept_edits",
  budget: { maxCostCents: 300, maxMinutes: 30 },
  usage: { inputTokens: 9_200, outputTokens: 2_400, costCents: 41 },
  sandbox: { kind: "hosted" },
  summary: "Built the table from plans.json, with monthly and annual prices.",
  error: null,
  changedFiles: ["src/pricing/PricingTable.tsx", "src/pricing/plans.ts"],
  conflicts: [],
  contentHidden: false,
  createdAt: minutesFromAt(-38),
  startedAt: minutesFromAt(-38),
  finishedAt: minutesFromAt(-20),
};

const viaClaude = { ...ALEX, agent: OPENCODE, runId: AGENT_RUN.id, lead: { agent: CLAUDE } };
const AGENT_ACTIVITY: ActivityItem[] = [
  { type: "version", at: minutesFromAt(-40), by: { ...ALEX, agent: CLAUDE }, version: 1, changes: [] },
  { type: "run", at: minutesFromAt(-38), by: viaClaude, run: AGENT_RUN },
  {
    type: "comment",
    at: minutesFromAt(-21),
    by: viaClaude,
    comment: { id: "c-13", taskId: "DEV-13", content: "Annual prices show per month, as on the old page. The table reads from `plans.json`.", author: viaClaude, createdAt: minutesFromAt(-21) },
  },
  { type: "version", at: minutesFromAt(-20), by: viaClaude, version: 4, changes: [{ field: "status", from: "in_progress", to: "in_review" }] },
  {
    type: "comment",
    at: minutesFromAt(-5),
    by: { ...SAM, agent: null },
    comment: { id: "c-14", taskId: "DEV-13", content: "Looks right on mobile too.", author: { ...SAM, agent: null }, createdAt: minutesFromAt(-5) },
  },
];

/** The task page's column with the real facts and activity; queries answered from here. */
function TaskPageBoard() {
  const [queryClient] = useState(() => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(taskBranchesQuery(ACTIVE.workspace.id, "DEV-13").queryKey, []);
    // "Waiting for its subagents": the subagent's own run names its lead's, which waits.
    client.setQueryData(leadRunQuery(AGENT_RUN.id).queryKey, { ...AGENT_RUN, helper: { swarmId: "swarm-1", lead: { runId: LEAD_RUN.id, agent: CLAUDE } } } as never);
    client.setQueryData(leadRunQuery(LEAD_RUN.id).queryKey, LEAD_RUN as never);
    return client;
  });
  return (
    <QueryClientProvider client={queryClient}>
      <Group title="A subagent's task" note="What is known of it in one line, with Started from and Created by in More; its activity under the description">
        <div className="@container/page flex h-[620px] flex-col overflow-y-auto rounded-xl border border-line-raised bg-background">
          <div className={cn(TASK_COLUMN, "flex flex-col gap-6 pt-5 pb-10")}>
            <div className="flex flex-col gap-2">
              <h1 className="text-[26px] leading-9 font-semibold tracking-[-0.02em] text-foreground">{AGENT_TASK.title}</h1>
              <TaskFacts task={AGENT_TASK} project={PRICING} canChange onChange={noop} />
            </div>
            <Markdown text={"Build the pricing table from the plan list: three plans, monthly and annual.\n\n- [x] Read the plans from `plans.json`\n- [ ] Check the sizes on mobile"} />
            <TaskActivity
              items={AGENT_ACTIVITY}
              taskId="DEV-13"
              workspaceId={ACTIVE.workspace.id}
              me={ALEX.userId}
              reviewer={AGENT_TASK.reviewer ?? null}
              now={new Date(minutesFromAt(0))}
            />
          </div>
        </div>
      </Group>
    </QueryClientProvider>
  );
}

function InboxBoard() {
  const group = leadGroups(INBOX_CARDS)[0]!;
  const merges: Approval[] = [ASK_TO_MERGE, { ...ASK_TO_MERGE, id: "ap-merge-2", input: { repo: "acme/web", number: 480, headSha: "1a2b3c4" } }];
  const page = {
    busy: false,
    onAll: noop,
    draw: (card: Approval) => (
      <ApprovalCard
        approval={card}
        run={card.run}
        agent={logoFor(card.run?.agent.id ?? "")}
        agentName={agentNameOf(card)}
        viewerId={ALEX.userId}
        deciding={undefined}
        denying={false}
        onDenyingChange={noop}
        onDecide={noop}
      />
    ),
  };
  const context = { viewerId: ALEX.userId, handled: false, teamOf: () => null };
  return (
    <div className="flex flex-col gap-6">
      <Group title="A lead's subagents ask several things" note="Each card is answered on its own; Allow all for pushes, Merge all">
        <AskedCardsView
          {...page}
          title={agentsLine(group, context).title}
          detail={leadGroupTitle("Claude Code", null, group.agents)}
          label="Cards from the subagents Claude Code started"
          cards={group.cards}
          all={[{ label: "Allow all 2 pushes", icon: Upload04Icon, cards: group.cards.slice(0, 2), failed: "Couldn't answer" }]}
        />
      </Group>
      <Group title="Merge all" note="Several pull requests are ready at once">
        <AskedCardsView {...page} title={mergeAllLine(merges).title} detail={mergeAllLine(merges).from} label="Pull requests" cards={merges} all={[{ label: "Merge all 2", icon: GitMergeIcon, cards: merges, failed: "Couldn't merge" }]} />
      </Group>
    </div>
  );
}

function InFlightBoard() {
  const sections = inFlightSections(parseInFlightRaw(IN_FLIGHT), { cards: [], runs: [] });
  return (
    <div className="flex h-[720px] flex-col overflow-hidden rounded-lg border border-border">
      <InFlightView sections={sections} logoFor={logoFor} viewerName={ALEX.name} loading={false} onOpenCard={noop} onOpenLead={noop} onOpenPull={noop} onOpenFrom={noop} onOpenRun={noop} />
    </div>
  );
}

function SettingsBoard() {
  const [settings, setSettings] = useState(HELPERS_DEFAULTS);
  const [maxHelpers, setMaxHelpers] = useState(0);
  return (
    <div className="flex flex-col gap-6">
      <HelpersSettingsView
        settings={settings}
        manage
        saving={false}
        onChange={(patch) => setSettings((current) => ({ ...current, ...patch, routines: { ...current.routines, ...(patch.routines ?? {}) } }))}
      />
      <Group title="A routine's form" note="Subagents it may start, none by default">
        <div className="rounded-lg border border-border">
          <AgentsItMayStartView value={maxHelpers} most={settings.routines.maxPerLead} onChange={setMaxHelpers} />
        </div>
      </Group>
      <Group title="A lead that stays, in Chats" note="Its state in place of the time">
        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
          {[standingWord({ kind: "waiting", going: 2, total: 5 }), standingWord({ kind: "needs_you" }), standingWord({ kind: "working" }), standingWord({ kind: "idle" })].map((word) => (
            <li key={word}>{word}</li>
          ))}
        </ul>
      </Group>
    </div>
  );
}

const report = (id: string, helper: string, runId: string, minutes: number, content: string, status: "finished" | "failed" | "stopped" = "finished"): Message => ({
  id,
  chatId: "chat-1",
  role: "assistant",
  content,
  attachments: [],
  author: { userId: ALEX.userId, agent: { id: "opencode", name: "OpenCode" }, name: ALEX.name },
  runId: "run-lead",
  createdAt: new Date(Date.parse("2026-12-06T10:00:00.000Z") + minutes * 60_000).toISOString(),
  source: "report",
  model: null,
  report: { helper, runId, status, task: { id: helper, title: "Pricing table component", team: "Engineering" } },
});

const REPORTS = leadReports([
  report("m1", "DEV-15", "run-DEV-15", 18, "Checked all 12 prices against Stripe. Two were off: **Team annual** ($32 → $30.72) and **Business monthly**. Fixed both in `prices.md`."),
  report("m2", "DEV-13", "run-DEV-13a", 9, "The table's tests failed on Safari: the sticky header overlaps the first row.", "failed"),
  report("m3", "DEV-13", "run-DEV-13b", 21, "Fixed the sticky header and kept the old row heights. Tests pass."),
  {
    id: "m4",
    chatId: "chat-1",
    role: "assistant",
    content: "",
    attachments: [],
    author: { userId: ALEX.userId, agent: { id: "opencode", name: "OpenCode" }, name: ALEX.name },
    runId: "run-lead",
    createdAt: "2026-12-06T10:30:00.000Z",
    source: "report",
    hidden: true,
    sources: ["Sales"],
    report: { hidden: true, team: "Sales" },
  },
]);

const LEAD_ENTRIES = parseActiveRuns([
  {
    id: "run-lead",
    kind: "chat",
    title: "Rebuild the pricing page",
    target: { chatId: "chat-1" },
    status: "waiting_helpers",
    helpers: { going: 2, total: 3 },
    place: { kind: "cloud", name: "Otterflo cloud" },
    startedAt: "2026-12-06T10:00:00.000Z",
    costUsd: 0.62,
    agent: { id: "claude-code", name: "Claude Code" },
    startedBy: ALEX,
    canStop: true,
  },
  {
    id: "run-DEV-13",
    kind: "task",
    title: "Pricing table component",
    target: { taskId: "DEV-13" },
    status: "running",
    currentStep: "Edit PricingTable.tsx",
    place: { kind: "cloud", name: "Otterflo cloud" },
    startedAt: "2026-12-06T10:08:00.000Z",
    costUsd: 0.41,
    agent: { id: "opencode", name: "OpenCode" },
    startedBy: ALEX,
    canStop: true,
  },
]);

function RestBoard() {
  const rows = LEAD_ENTRIES.map((entry) => runningRow(entry, null, ALEX.userId)!);
  const planner = new AgentsNoticePlanner("ws-gallery");
  planner.seed([], ALEX.userId);
  const now = Date.parse("2026-12-06T10:31:00.000Z");
  const [one] = planner.plan([INBOX_CARDS[0]!], { userId: ALEX.userId, viewing: null }, now).notices;
  const [grouped] = planner.plan(INBOX_CARDS, { userId: ALEX.userId, viewing: null }, now + 30_000).notices;
  const author = { name: ALEX.name, agent: { id: "opencode", name: "OpenCode" } };
  const start = leadStartLine({ name: "Claude Code" }, "OpenCode", ALEX.name);
  return (
    <div className="flex flex-col gap-6">
      <Group title="Reports, folded into the card" note="One per run; the reader sees no report of a run they can't see">
        <CardState leadAgent="Claude Code" rows={[READY, { ...WORKING, state: "finished", review: READY.review }, HIDDEN]} person={person} pool={POOL} reports={REPORTS} />
      </Group>
      <Group title="A report, open" note="Run 1 failed, run 2 finished">
        <div className="flex max-w-xl flex-col gap-2.5">
          <Reports reports={REPORTS.byHelper.get("DEV-13") ?? []} />
        </div>
        <p className="text-xs text-muted-foreground">{hiddenReportsText(REPORTS.hidden)}</p>
      </Group>
      <Group title="A lead's messages in a subagent's session" note="Queued at its turn's end, or cut in">
        <div className="flex w-80 flex-col gap-2">
          <FollowUpNote block={{ kind: "follow_up", key: "f1", from: { runId: "run-lead", agent: { id: "claude-code", name: "Claude Code" } }, text: "Keep the old row heights.", mode: "queue", at: null }} />
          <FollowUpNote block={{ kind: "follow_up", key: "f2", from: { runId: "run-lead", agent: { id: "claude-code", name: "Claude Code" } }, text: "Stop: the copy changed. Use the new **plan names**.", mode: "interrupt", at: null }} />
        </div>
      </Group>
      <Group title="Waiting for its subagents, in the Running list" note="No clock; the badge counts the agent at work only">
        <div className="flex w-[400px] flex-col gap-1 rounded-lg border border-border p-1.5">
          {rows.map((row) => (
            <RunningRowView key={row.id} row={row} now={now} onOpen={noop} onStop={noop} />
          ))}
        </div>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <RunningMark summary={runningSummary(rows)} /> The Running item
        </span>
      </Group>
      <Group title="The app's notification" note="One subagent by name; then, 30 seconds on, the group">
        <ul className="flex w-96 flex-col gap-2">
          {[one, grouped].map((notice) =>
            notice ? (
              <li key={notice.title} className="flex flex-col gap-0.5 rounded-lg border border-border bg-muted px-3 py-2">
                <span className="text-sm font-semibold">{notice.title}</span>
                <span className="truncate text-xs text-muted-foreground">{notice.body}</span>
              </li>
            ) : null,
          )}
        </ul>
      </Group>
      <Group title="Activity lines" note="History, a task's activity, comments; Usage's top runs">
        <ul className="flex flex-col gap-1 text-xs">
          <li>{authorWithLead(author, { name: "Claude Code" })} · 4 edits</li>
          <li>
            <span className="font-medium">{agentWho("OpenCode", { name: "Claude Code" })}</span> <span className="text-muted-foreground">moved it to In review</span>
          </li>
          <li>
            <span className="font-medium">{start.who}</span> <span className="text-muted-foreground">{start.text}</span>
          </li>
          <li className="text-muted-foreground">{treeCostLine({ helpers: 3, treeCostCents: 412, costCents: 120 })}</li>
        </ul>
      </Group>
    </div>
  );
}

export function AgentsGallery() {
  return (
    <ActiveWorkspaceContext value={ACTIVE}>
      <div className="min-h-svh bg-muted/40 px-8 py-8">
        <div className="mx-auto flex max-w-[1180px] flex-col gap-10">
          <h1 className="text-lg font-semibold">Subagents: every state</h1>
          <div data-shot="card">
            <BoardPair id="card" number="01" title="The agents card, in a chat and in a task lead's activity" board={CardBoard} />
          </div>
          <div data-shot="start">
            <BoardPair id="start" number="02" title="The start card" board={StartBoard} />
          </div>
          <div data-shot="decisions">
            <BoardPair id="decisions" number="03" title="Decision cards" board={DecisionBoard} />
          </div>
          <div data-shot="panel">
            <BoardPair id="panel" number="04" title="The tree, the stop confirm and Review all" board={PanelBoard} />
          </div>
          <div data-shot="tasks">
            <BoardPair id="tasks" number="05" title="Tasks: Started from, and Subagents it started" board={TaskBoard} />
          </div>
          <div data-shot="task-page">
            <BoardPair id="task-page" number="05b" title="A subagent's task page" board={TaskPageBoard} stacked />
          </div>
          <div data-shot="inbox">
            <BoardPair id="inbox" number="06" title="The Inbox" board={InboxBoard} />
          </div>
          <div data-shot="in-flight">
            <BoardPair id="in-flight" number="07" title="In flight" board={InFlightBoard} />
          </div>
          <div data-shot="settings">
            <BoardPair id="settings" number="08" title="Settings, a routine's form and Chats" board={SettingsBoard} />
          </div>
          <div data-shot="rest">
            <BoardPair id="rest" number="09" title="Reports, follow-ups, the Running list, notifications and activity" board={RestBoard} />
          </div>
        </div>
      </div>
    </ActiveWorkspaceContext>
  );
}
