import { useState } from "react";
import { BoardPair, Group } from "@/routes/dev/gallery-kit";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { Approval, ApprovalDecision } from "@/features/chats/run-types";
import type { TaskSummary } from "@/features/tasks/types";
import { AgentsCardView, type PoolNumbers } from "./agents-card";
import { AgentsTreeView } from "./agents-tree";
import { DecisionCard, DecisionOutcomeRow } from "./decision-card";
import {
  ALEX,
  ASK_PERSON,
  ASK_TO_MERGE,
  ASK_TO_MERGE_BLOCKED,
  EVERY_STATE,
  HIDDEN,
  IN_FLIGHT,
  INBOX_CARDS,
  READY,
  START_CARD,
  START_CARD_PRIVATE,
  THREE,
  WORKING,
} from "./fixtures";
import { inFlightSections, leadGroups } from "./group";
import { InFlightView } from "./in-flight-page";
import { AgentsGroupView, MergeAllView } from "./inbox-rows";
import { parseInFlightRaw, readStartCard } from "./parse";
import { ReviewAllBarView, reviewAllLines } from "./review-all";
import { AgentsItMayStartView } from "./routine-field";
import { HelpersSettingsView } from "./settings-section";
import { StartAgentsView } from "./start-card";
import { StopConfirmList } from "./stop-confirm";
import { AgentsItStartedView, StartedFromView } from "./task-lines";
import { HELPERS_DEFAULTS } from "./types";
import { standingWord } from "./words";

/*
 * Development only (`/dev/agents`): agents that start agents in every state, with made-up data,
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

function CardBoard() {
  return (
    <div className="flex flex-col gap-6">
      <Group title="Waiting for its agents" note="W138: one ready, one needing the person, one working, with Stop all">
        <AgentsCardView leadAgent="Claude Code" rows={THREE} logoFor={logoFor} person={person} waiting pool={POOL} onOpenTask={noop} onReview={noop} onStopAll={noop} />
      </Group>
      <Group title="Every state" note="A row the reader can't see says only its team">
        <AgentsCardView leadAgent="Claude Code" rows={EVERY_STATE} logoFor={logoFor} person={person} waiting={false} pool={POOL} plan={{ path: "/Engineering/plans/Pricing page.md", onOpen: noop }} onOpenTask={noop} onReview={noop} />
      </Group>
      <Group title="Seen by a teammate" note="Needs Alex, not Needs you">
        <AgentsCardView leadAgent="OpenCode" rows={[WORKING, EVERY_STATE[1]!, HIDDEN]} logoFor={logoFor} person={{ name: ALEX.name, isViewer: false }} waiting={false} pool={null} onOpenTask={noop} />
      </Group>
    </div>
  );
}

function StartBoard() {
  const card = readStartCard(START_CARD)!;
  const always = readStartCard(START_CARD_PRIVATE)!;
  return (
    <div className="flex flex-col gap-6">
      <Group title="Start 3 agents?" note="Each run as a row, the estimate, from this run's budget">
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
      <Group title="The tree in the session panel" note="Picking an agent shows its session">
        <div className="w-80">
          <AgentsTreeView lead={{ runId: "run-lead", agentName: "Claude Code", detail: "Waiting for 2 of 3 agents" }} rows={[...THREE, HIDDEN]} shownRunId={shown} onPick={setShown} />
        </div>
      </Group>
      <Group title="The stop confirm's list" note="Stop Claude Code and the 2 agents it started?">
        <StopConfirmList rows={THREE.filter((row) => row.state !== "finished")} />
      </Group>
      <Group title="Review all" note="Beside the lead's own review">
        <ReviewAllBarView leadAgent="Claude Code" lines={reviewAllLines("Claude Code", 2, [READY, ...EVERY_STATE])} agents={2} busy={null} onReview={noop} />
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
  path: `/Engineering/tasks/${id} ${title}.md`,
  updatedAt: "2026-12-06T10:00:00.000Z",
  error: null,
  running: null,
  lastRun: null,
  ...overrides,
});

function TaskBoard() {
  return (
    <div className="flex flex-col gap-6">
      <Group title="An agent's task" note="Started from its lead's task, with its agent and state">
        <StartedFromView of={{ runId: "run-lead", leadAgent: "Claude Code", leadTaskId: "DEV-12", startedFor: ALEX.name, parent: { id: "DEV-12", title: "Rebuild the pricing page" } }} leadState="Waiting for its agents" />
        <StartedFromView of={{ runId: "run-chat", leadAgent: "Claude Code", leadTaskId: null, startedFor: ALEX.name, parent: null }} leadState="Done" />
      </Group>
      <Group title="Agents it started" note="On a task lead's page">
        <AgentsItStartedView
          tasks={[
            helperTask("DEV-13", "Pricing table component", { running: { runId: "r-13", agentName: "OpenCode", startedFor: ALEX.name, startedAt: "2026-12-06T10:00:00.000Z" }, lastRun: { status: "running", changedFiles: 0 } }),
            helperTask("DEV-14", "Plan comparison copy", { running: { runId: "r-14", agentName: "Claude Code", startedFor: ALEX.name, startedAt: "2026-12-06T10:00:00.000Z" }, lastRun: { status: "waiting_approval", changedFiles: 0 } }),
            helperTask("DEV-15", "Check prices against Stripe", { status: "in_review", lastRun: { status: "finished", changedFiles: 3 } }),
            helperTask("DEV-19", "Currency formatting", { status: "done", lastRun: { status: "finished", changedFiles: 2 } }),
          ]}
        />
      </Group>
    </div>
  );
}

function InboxBoard() {
  const group = leadGroups(INBOX_CARDS)[0]!;
  const [selected, setSelected] = useState(true);
  return (
    <div className="flex flex-col gap-6" role="list">
      <Group title="A group per lead" note="Its agents' cards, each answered on its own; Allow all for pushes, Merge all">
        <AgentsGroupView group={group} selected={selected} viewerId={ALEX.userId} logoFor={logoFor} deciding={{}} onSelect={() => setSelected(true)} onOpen={() => setSelected(false)} onDecide={noop} onAllowAll={noop} />
        <AgentsGroupView group={group} selected={false} viewerId={ALEX.userId} logoFor={logoFor} deciding={{}} onSelect={noop} onOpen={noop} onDecide={noop} onAllowAll={noop} />
      </Group>
      <Group title="Merge all" note="Several merge cards open at once">
        <MergeAllView cards={[ASK_TO_MERGE, { ...ASK_TO_MERGE, id: "ap-merge-2", input: { repo: "acme/web", number: 480, headSha: "1a2b3c4" } }]} selected={false} merging={false} onSelect={noop} onMergeAll={noop} />
      </Group>
    </div>
  );
}

function InFlightBoard() {
  const sections = inFlightSections(parseInFlightRaw(IN_FLIGHT), { cards: [], runs: [] });
  return (
    <div className="h-[720px] overflow-hidden rounded-lg border border-border">
      <InFlightView sections={sections} logoFor={logoFor} viewerName={ALEX.name} loading={false} onOpenCard={noop} onOpenLead={noop} onOpenTask={noop} onOpenFrom={noop} onOpenRun={noop} />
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
      <Group title="A routine's form" note="Agents it may start, none by default">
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

export function AgentsGallery() {
  return (
    <ActiveWorkspaceContext value={ACTIVE}>
      <div className="min-h-svh bg-muted/40 px-8 py-8">
        <div className="mx-auto flex max-w-[1180px] flex-col gap-10">
          <h1 className="text-lg font-semibold">Agents that start agents: every state</h1>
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
            <BoardPair id="tasks" number="05" title="Tasks: Started from, and Agents it started" board={TaskBoard} />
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
        </div>
      </div>
    </ActiveWorkspaceContext>
  );
}
