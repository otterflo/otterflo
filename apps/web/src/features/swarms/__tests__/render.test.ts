import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Approval } from "@/features/chats/run-types";
import { ApprovalInput } from "@/features/chats/approval-input";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import { AgentsCardView, poolNumbers, stillReserved, type AgentsCardViewProps } from "../agents-card";
import { AgentsTreeView } from "../agents-tree";
import { DecisionCard, DecisionOutcomeRow, decisionOutcome, decisionSettled } from "../decision-card";
import {
  ALEX,
  ASK_PERSON,
  ASK_TO_MERGE,
  ASK_TO_MERGE_BLOCKED,
  EVERY_STATE,
  HIDDEN,
  IN_FLIGHT,
  INBOX_CARDS,
  LEAD_RUN,
  NEEDS_YOU,
  READY,
  SAM,
  START_CARD,
  START_CARD_PRIVATE,
  THREE,
  WORKING,
} from "../fixtures";
import { inFlightSections, leadGroups } from "../group";
import { InFlightView } from "../in-flight-page";
import { AgentsGroupView, MergeAllView } from "../inbox-rows";
import { parseInFlightRaw, readStartCard, runSwarmFields } from "../parse";
import { ReviewAllBarView, reviewAllLines, reviewAllOutcome } from "../review-all";
import { AgentsItMayStartView, helperChoices, routineTakesHelpers } from "../routine-field";
import { HelpersSettingsView, numberChoices } from "../settings-section";
import { StartAgentsView } from "../start-card";
import { StopConfirmList } from "../stop-confirm";
import { HELPERS_DEFAULTS } from "../types";

const noop = () => undefined;
const logoFor = (agentId: string) => (agentId ? { id: agentId } : null);
const render = <P extends object>(component: ComponentType<P>, props: P) => renderToStaticMarkup(createElement(component, props));
/** The visible words, tags and entities gone. */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
/** Each button's text. */
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((match) => textOf(match[1]!));

const card = (props: Partial<AgentsCardViewProps>) =>
  render(AgentsCardView, { leadAgent: "Claude Code", rows: THREE, logoFor, person: { name: ALEX.name, isViewer: true }, waiting: false, pool: null, ...props });

describe("the agents card", () => {
  it("draws W138: three agents, the lead waiting for two, with Stop all", () => {
    const html = card({ waiting: true, pool: { spentCents: 140, maxCostCents: 500, spentMinutes: 22, maxMinutes: 60 }, onReview: noop, onOpenTask: noop, onStopAll: noop });
    const text = textOf(html);
    expect(html).toContain('aria-label="Claude Code started 3 subagents"');
    expect(text).toContain("Claude Code started 3 subagents");
    expect(text).toContain("1 needs you");
    expect(text).toContain("DEV-15 Check prices against Stripe");
    expect(text).toContain("Ready for review · 3 files +142 −8");
    expect(text).toContain("Needs you · git_push");
    expect(text).toContain("Working · 14 steps · Edit PricingTable.tsx");
    expect(text).toContain("Waiting for 2 of 3 subagents · $1.40 of $5.00 · 22 of 60 min");
    // Review on the row ready for review only; Stop all while the lead waits.
    expect(buttons(html).filter((label) => label === "Review")).toHaveLength(1);
    expect(buttons(html)).toContain("Stop all");
    // The sea moves while agents work.
    expect(html).toContain('data-state="working"');
  });

  it("draws every state, and a row the reader can't see as its team only", () => {
    const html = card({ rows: EVERY_STATE, onReview: noop });
    const text = textOf(html);
    for (const words of ["Waiting for a place", "Starting · waiting for Alex's MacBook Pro", "PR open · checks failing", "Failed", "Stopped", "A run in Sales"]) {
      expect(text).toContain(words);
    }
    expect(html.match(/data-agent-state="/g)).toHaveLength(EVERY_STATE.length - 1);
    // Not waiting: no Stop all; costs only where it spent on keys.
    expect(buttons(html)).not.toContain("Stop all");
    expect(text).toContain("$0.41");
    expect(text).toContain("Claude Code started 11 subagents");
  });

  it("says whom a card waits for to a teammate, and links a standing lead's plan", () => {
    const html = card({ rows: [NEEDS_YOU], person: { name: ALEX.name, isViewer: false }, plan: { path: "/Engineering/plans/Pricing.md", onOpen: noop } });
    expect(textOf(html)).toContain("Needs Alex · git_push");
    expect(buttons(html)).toContain("Plan");
  });

  it("draws nothing for a run that started no agents", () => {
    expect(card({ rows: [] })).toBe("");
  });

  it("counts the pool: the lead's own spend and its agents', of the lead's budget", () => {
    expect(poolNumbers(LEAD_RUN.budget, 30, runSwarmFields(LEAD_RUN).swarm, THREE)).toEqual({ spentCents: 170, maxCostCents: 500, spentMinutes: 22, maxMinutes: 60 });
    // Without the lead's roll-up, its rows say.
    expect(poolNumbers(LEAD_RUN.budget, null, null, [WORKING, NEEDS_YOU, HIDDEN])).toEqual({ spentCents: 104, maxCostCents: 500, spentMinutes: 15, maxMinutes: 60 });
    expect(poolNumbers(null, 0, null, THREE)).toBeNull();
    expect(stillReserved(THREE)).toEqual({ cents: 136, minutes: 15 });
  });
});

describe("the start card", () => {
  it("draws each run, the summary and the estimate", () => {
    const text = textOf(render(StartAgentsView, { card: readStartCard(START_CARD)!, workspaceName: "Acme", logoFor }));
    expect(text).toContain("Up to $3.00 and 45 minutes of Otterflo cloud time, from this run's $5.00 and 60 minutes.");
    expect(text).toContain("Pricing table component");
    expect(text).toContain("OpenCode · Engineering · Otterflo cloud · /Engineering/web/src/pricing");
    expect(text).toContain("$1.20 · 15 min");
    expect(text).toContain("Up to 3 subagents · up to $3.00 and 45 minutes · in Otterflo cloud on Acme's keys · up to 45 of the 540 included minutes left this month");
    expect(text).not.toContain("plan's 5-hour limit");
  });

  it("draws the plan warning, the private-context line and the place's note", () => {
    const text = textOf(render(StartAgentsView, { card: readStartCard(START_CARD_PRIVATE)!, workspaceName: "Acme", logoFor }));
    expect(text).toContain("This runs 2 subagents on your Claude plan at once, with this run: 3 sessions drawing on one plan's 5-hour limit.");
    expect(text).toContain("This chat used /Finance and sam@acme.example, which some of Sales can't open. Everyone on Sales will see these 2 tasks and what the subagents do on them.");
    expect(text).toContain("No repo checkout on Alex's MacBook Pro.");
  });
});

describe("the start card in the approval card", () => {
  const input = (approval: Approval) =>
    textOf(renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(ApprovalInput, { approval, agentName: "Claude Code", mine: true }))));

  it("draws the runs it would start, not the call's raw input", () => {
    const text = input(START_CARD);
    expect(text).toContain("Check prices against Stripe");
    expect(text).not.toContain('"instructions"');
  });

  it("still draws the API's own reading when the call was cut, and says why it can't be allowed", () => {
    const text = input({ ...START_CARD, inputTruncated: true, input: { helpers: [], inputTruncated: true } });
    expect(text).toContain("Pricing table component");
    expect(text).toContain("Part of this call was cut, so you can't allow it. Deny it and ask Claude Code to start fewer subagents at once.");
  });
});

describe("decision cards", () => {
  const decision = (approval: Approval, viewerId = ALEX.userId) => render(DecisionCard, { approval, agent: { id: "claude-code" }, agentName: "Claude Code", viewerId, deciding: undefined, onDecide: noop });

  it("asks with buttons: the title, the summary, each option, Other and the images", () => {
    const html = decision(ASK_PERSON);
    const text = textOf(html);
    expect(text).toContain("Which headline goes on the pricing page?");
    expect(text).toContain("Both fit the hero.");
    expect(buttons(html)).toEqual(["Headline A on the hero", "Simple pricing for every team", "Pay for what your team uses", "Send"]);
    expect(html).toContain('placeholder="Other"');
  });

  it("shows a teammate whom it waits for, without the buttons", () => {
    const html = decision(ASK_PERSON, SAM.userId);
    expect(textOf(html)).toContain("Waiting for Alex");
    expect(buttons(html)).toEqual(["Headline A on the hero"]);
  });

  it("asks to merge with the pull request's checks, files and lines", () => {
    const html = decision(ASK_TO_MERGE);
    const text = textOf(html);
    expect(text).toContain("Merge #482 Annual plan toggle?");
    expect(text).toContain("acme/web Checks passing 6 files +214 −31");
    expect(buttons(html)).toEqual(["Not yet", "Merge"]);
  });

  it("says why it can't merge, and offers nothing", () => {
    const html = decision(ASK_TO_MERGE_BLOCKED);
    expect(textOf(html)).toContain("Can't merge now. A required check failed: test (web).");
    expect(buttons(html)).toEqual([]);
  });

  it("folds to what was chosen, or to Merged or Closed elsewhere", () => {
    expect(decisionOutcome({ ...ASK_PERSON, status: "allowed", message: "Simple pricing for every team" }, ALEX, ALEX.userId)).toBe("You chose Simple pricing for every team");
    expect(decisionOutcome({ ...ASK_PERSON, status: "allowed", message: "Simple pricing for every team" }, SAM, ALEX.userId)).toBe("Sam chose Simple pricing for every team");
    expect(decisionOutcome({ ...ASK_PERSON, status: "canceled" }, null, ALEX.userId)).toBe("Closed");
    expect(decisionOutcome({ ...ASK_PERSON, status: "expired" }, null, ALEX.userId)).toBe("Nobody answered in time");
    expect(decisionOutcome({ ...ASK_TO_MERGE, status: "allowed" }, ALEX, ALEX.userId)).toBe("Merged by you");
    expect(decisionOutcome({ ...ASK_TO_MERGE, status: "denied" }, ALEX, ALEX.userId)).toBe("You said not yet");
    const closed = { ...ASK_TO_MERGE, pullRequest: { title: "Annual plan toggle", state: "closed" } };
    expect(decisionSettled(closed)).toBe(true);
    expect(decisionOutcome(closed, null, ALEX.userId)).toBe("Closed");
    expect(decisionSettled(ASK_TO_MERGE)).toBe(false);
    // Merged elsewhere while it waited: the card folds.
    expect(textOf(decision({ ...ASK_TO_MERGE, pullRequest: { title: "Annual plan toggle", state: "merged" } }))).toContain("Merged");
    expect(textOf(render(DecisionOutcomeRow, { approval: { ...ASK_PERSON, status: "allowed", message: "Pay for what your team uses" }, by: ALEX, viewerId: ALEX.userId }))).toContain(
      "Which headline goes on the pricing page? You chose Pay for what your team uses",
    );
  });
});

describe("the tree in the session panel", () => {
  it("lists the lead and its agents; the selected one by color, never weight", () => {
    const html = render(AgentsTreeView, { lead: { runId: "run-lead", agentName: "Claude Code", detail: "Waiting for 2 of 3 subagents" }, rows: [...THREE, HIDDEN], shownRunId: "run-DEV-13", onPick: noop });
    const text = textOf(html);
    expect(text).toContain("Claude Code Waiting for 2 of 3 subagents");
    expect(text).toContain("DEV-13 Pricing table component Working");
    expect(text).toContain("A run in Sales");
    const selected = html.match(/<button[^>]*aria-current="true"[^>]*>/)![0];
    expect(selected).toContain("bg-tint");
    expect(selected).not.toMatch(/font-(medium|semibold|bold)/);
    expect(render(AgentsTreeView, { lead: { runId: "run-lead", agentName: "Claude Code", detail: null }, rows: [], shownRunId: "run-lead", onPick: noop })).toBe("");
  });

  it("indents the agents an agent started once more", () => {
    const html = render(AgentsTreeView, {
      lead: { runId: "run-lead", agentName: "Claude Code", detail: null },
      rows: [WORKING],
      nested: (runId, depth) => (runId === "run-DEV-13" ? createElement("li", { "data-depth": depth }, "nested") : null),
      shownRunId: "run-lead",
      onPick: noop,
    });
    expect(html).toContain('data-depth="2"');
  });
});

describe("stopping and reviewing a lead's agents", () => {
  it("lists the agents a stop stops", () => {
    const text = textOf(render(StopConfirmList, { rows: [WORKING, NEEDS_YOU, HIDDEN] }));
    expect(text).toContain("DEV-13 Pricing table component Working · 14 steps · Edit PricingTable.tsx");
    expect(text).toContain("DEV-14 Plan comparison copy Needs you · git_push");
    expect(text).toContain("A run in Sales");
  });

  it("offers Keep all and Rewind all, with the lead's files and each agent's", () => {
    const lines = reviewAllLines("Claude Code", 2, [...EVERY_STATE, READY]);
    expect(lines.map((line) => [line.label, line.files])).toEqual([
      ["Claude Code", 2],
      ["DEV-15 Check prices against Stripe", 3],
      ["DEV-16 Annual plan toggle", 2],
      ["DEV-22 Plan badge colors", 1],
      ["DEV-15 Check prices against Stripe", 3],
    ]);
    const html = render(ReviewAllBarView, { leadAgent: "Claude Code", lines: lines.slice(0, 2), agents: 1, busy: null, onReview: noop });
    expect(textOf(html)).toContain("Claude Code and its 1 subagent changed 5 files");
    expect(buttons(html)).toEqual(["Rewind all", "Keep all"]);
    expect(render(ReviewAllBarView, { leadAgent: "Claude Code", lines: [], agents: 0, busy: null, onReview: noop })).toBe("");
    expect(reviewAllOutcome("keep", { files: [{ path: "/a", nodeId: null, runId: null, decision: "keep", result: "kept" }, { path: "/b", nodeId: null, runId: null, decision: "keep", result: "conflict" }], tasks: [] })).toBe(
      "Kept 1 file · 1 file changed since, left as they are",
    );
  });
});

describe("the Inbox", () => {
  const group = leadGroups(INBOX_CARDS)[0]!;
  const view = (selected: boolean, viewerId = ALEX.userId) =>
    render(AgentsGroupView, { group, selected, viewerId, logoFor, deciding: {}, onSelect: noop, onOpen: noop, onDecide: noop, onAllowAll: noop });

  it("shows a group per lead, and its cards with Allow all once opened", () => {
    expect(textOf(view(false))).toContain("Claude Code for Alex Morgan · 3 subagents it started");
    expect(textOf(view(false))).toContain("Rebuild the pricing page · 2 pushes · 1 merge");
    expect(textOf(view(false))).toContain("3 cards");
    expect(buttons(view(false))).toEqual(["Claude Code for Alex Morgan · 3 subagents it started"]);
    const open = buttons(view(true));
    expect(open).toContain("Allow all 2 pushes");
    expect(open).toContain("Merge");
    expect(open.filter((label) => label === "Allow once")).toHaveLength(2);
    // A teammate sees the cards, not the buttons.
    expect(buttons(view(true, SAM.userId))).toEqual(["Claude Code for Alex Morgan · 3 subagents it started"]);
  });

  it("tells a stray click which of a group's cards go out through an app", () => {
    const [push, ...others] = group.cards;
    const email = { ...push!, id: "ap-email", tool: "run_plugin_api", plugin: EMAIL_CARD };
    const html = render(AgentsGroupView, { group: { ...group, cards: [email, push!, ...others] }, selected: true, viewerId: ALEX.userId, logoFor, deciding: {}, onSelect: noop, onOpen: noop, onDecide: noop, onAllowAll: noop });
    expect(html).toContain('data-approval-card="ap-email" data-goes-out="true"');
    expect(html).toContain(`data-approval-card="${push!.id}"`);
    expect(html.match(/data-goes-out/g)).toHaveLength(1);
  });

  it("offers Merge all when several merge cards are open", () => {
    const html = render(MergeAllView, { cards: [ASK_TO_MERGE, { ...ASK_TO_MERGE, id: "ap-merge-2", input: { repo: "acme/web", number: 480 } }], selected: false, merging: false, onSelect: noop, onMergeAll: noop });
    expect(textOf(html)).toContain("2 pull requests ready to merge #482, #480");
    expect(buttons(html)).toEqual(["Merge all 2"]);
  });
});

describe("In flight", () => {
  it("draws its four sections", () => {
    const sections = inFlightSections(parseInFlightRaw(IN_FLIGHT), { cards: [], runs: [] });
    const html = render(InFlightView, { sections, logoFor, viewerName: ALEX.name, loading: false, onOpenCard: noop, onOpenLead: noop, onOpenTask: noop, onOpenFrom: noop, onOpenRun: noop });
    const text = textOf(html);
    expect(text).toContain("Needs you 3");
    expect(text).toContain("Agents at work 1");
    expect(text).toContain("Claude Code · Rebuild the pricing page");
    expect(text).toContain("Waiting for 2 of 3 subagents · $1.40 of $5.00 · 22 of 60 min");
    expect(text).toContain("Pull requests 2");
    expect(text).toContain("acme/web#482 Annual plan toggle Checks failing Watching DEV-16");
    expect(text).toContain("Working 3 2 in Otterflo cloud, 1 on Alex's MacBook Pro");
    expect(text).toContain("DEV-13 Pricing table component Edit PricingTable.tsx");
    expect(text).toContain("Push 2 commits");
  });

  it("says when a section is empty", () => {
    const html = render(InFlightView, { sections: inFlightSections(null, { cards: [], runs: [] }), logoFor, viewerName: ALEX.name, loading: false, onOpenCard: noop, onOpenLead: noop, onOpenTask: noop, onOpenFrom: noop, onOpenRun: noop });
    const text = textOf(html);
    expect(text).toContain("Nothing needs you right now.");
    expect(text).toContain("No agent has started subagents for you.");
    expect(text).toContain("No open pull requests from your conversations.");
    expect(text).toContain("Nothing is running.");
  });
});

describe("settings", () => {
  it("shows the workspace's limits to owners and admins", () => {
    const html = render(HelpersSettingsView, { settings: HELPERS_DEFAULTS, manage: true, saving: false, onChange: noop });
    const text = textOf(html);
    for (const label of ["Subagents", "Runs can start subagents", "Subagents one run may start", "Working at once", "Tries after the first", "Subagents can start subagents", "Subagents a routine's run may start", "Subagents can use people's own plans"]) {
      expect(text).toContain(label);
    }
    expect(text).not.toContain("Owners and admins change these");
    expect(html).not.toMatch(/data-disabled/);
  });

  it("shows members the limits, without changing them, and only the switch while it's off", () => {
    const member = render(HelpersSettingsView, { settings: HELPERS_DEFAULTS, manage: false, saving: false, onChange: noop });
    expect(textOf(member)).toContain("Owners and admins change these");
    expect(member).toMatch(/data-disabled/);
    const off = textOf(render(HelpersSettingsView, { settings: { ...HELPERS_DEFAULTS, enabled: false }, manage: true, saving: false, onChange: noop }));
    expect(off).toContain("Runs can start subagents");
    expect(off).not.toContain("Working at once");
  });

  it("offers the numbers a setting may take", () => {
    expect(numberChoices(16, 4)).toEqual([1, 2, 3, 4, 5, 6, 8, 10, 12, 16]);
    expect(numberChoices(5, 2, 0)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(numberChoices(50, 7)).toContain(7);
    expect(helperChoices(4, 0)).toEqual([0, 1, 2, 3, 4]);
    // A value above the workspace's limit stays visible until its owner lowers it.
    expect(helperChoices(2, 4)).toEqual([0, 1, 2, 4]);
  });

  it("offers a routine's agents only once the API keeps the limit", () => {
    expect(routineTakesHelpers(null)).toBe(false);
    expect(routineTakesHelpers({ limits: { maxRunsPerDay: 24 } })).toBe(false);
    expect(routineTakesHelpers({ limits: { maxRunsPerDay: 24, maxHelpers: 0 } })).toBe(true);
  });

  it("starts a routine's agents at none", () => {
    expect(textOf(render(AgentsItMayStartView, { value: 0, most: 4, onChange: noop }))).toContain("Subagents it may start");
    expect(textOf(render(AgentsItMayStartView, { value: 0, most: 4, onChange: noop }))).toContain("None");
  });
});
