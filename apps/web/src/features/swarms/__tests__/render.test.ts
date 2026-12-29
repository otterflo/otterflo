import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree } from "@/test/fixtures";
import type { Approval } from "@/features/chats/run-types";
import { ApprovalInput } from "@/features/chats/approval-input";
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
  LEAD_RUN,
  NEEDS_YOU,
  READY,
  SAM,
  START_CARD,
  START_CARD_PRIVATE,
  THREE,
  WORKING,
} from "../fixtures";
import { inFlightSections } from "../group";
import { InFlightView } from "../in-flight-page";
import { parseInFlightRaw, readStartCard, runSwarmFields } from "../parse";
import { AgentsItMayStartView, helperChoices, routineTakesHelpers } from "../routine-field";
import { HelpersSettingsView, numberChoices } from "../settings-section";
import { StartAgentsView } from "../start-card";
import { StopConfirmList } from "../stop-confirm";
import { HELPERS_DEFAULTS, type InFlightPullRequest } from "../types";

const tree = loadTree(emptyTree, fullTree());
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => tree,
}));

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

const alex = { name: ALEX.name, isViewer: true };
const card = (props: Partial<AgentsCardViewProps>) => render(AgentsCardView, { leadAgent: "Claude Code", rows: THREE, person: alex, open: true, onToggle: noop, pool: null, ...props });

describe("the subagents' card", () => {
  it("is one line until it is opened: how many there are, how many are done, and whether one waits for the reader", () => {
    const html = card({ open: false, pool: { spentCents: 140, maxCostCents: 500, spentMinutes: 22, maxMinutes: 60 }, onStopAll: noop });
    expect(html).toContain('aria-label="Claude Code started 3 subagents"');
    expect(html).toContain('aria-expanded="false"');
    expect(textOf(html)).toBe("3 subagents, 1 done Waiting for you");
    expect(buttons(html)).toHaveLength(1);
    // The dots move while they work, and say so to who can't see them.
    expect(html).toContain('data-state="working"');
    expect(html).toContain('aria-label="Subagents at work"');
  });

  it("opens to each one, what all of them spent, and Stop all", () => {
    const html = card({ pool: { spentCents: 140, maxCostCents: 500, spentMinutes: 22, maxMinutes: 60 }, onStopAll: noop });
    const text = textOf(html);
    expect(text).toContain("Check prices against Stripe In review DEV-15 · Otterflo · $0.36 3 files changed +142 −8");
    expect(text).toContain("Plan comparison copy Waiting for you DEV-14 · Claude Code · Wants to push its branch · $0.63");
    // One that works says what it does; its dots say that it works.
    expect(html).toContain('aria-label="Working"');
    expect(text).toContain("Pricing table component DEV-13 · OpenCode · Edit PricingTable.tsx · $0.41");
    expect(text).toContain("$1.40 of $5.00 · 22 of 60 min");
    expect(buttons(html).slice(1)).toEqual(["3 files changed +142 −8", "Stop all"]);
    expect(html).toContain('title="14 steps"');
    expect(html).toContain('title="Up to $1.36 and 15 min for 2 subagents"');
  });

  it("draws every state, and a row the reader can't see as its team only", () => {
    const html = card({ rows: EVERY_STATE });
    const text = textOf(html);
    for (const words of ["Waiting for a place", "Starting DEV-18", "Waiting for Alex's MacBook Pro", "PR open DEV-16", "checks failing", "Failed", "Stopped", "A run in Sales"]) {
      expect(text).toContain(words);
    }
    expect(html.match(/data-agent-state="/g)).toHaveLength(EVERY_STATE.length - 1);
    expect(html).toContain('aria-label="Claude Code started 11 subagents"');
    expect(buttons(html)).not.toContain("Stop all");
  });

  it("says how a finished one's task stands once that is known", () => {
    expect(textOf(card({ rows: [READY], tasks: new Map([["DEV-15", "done"]]) }))).toContain("Check prices against Stripe Done DEV-15");
    expect(textOf(card({ rows: [READY] }))).toContain("Check prices against Stripe In review DEV-15");
  });

  it("is amber only for the person it waits for: a teammate reads whom", () => {
    const html = card({ rows: [NEEDS_YOU], person: { name: ALEX.name, isViewer: false }, plan: { path: "/Engineering/plans/Pricing.md", onOpen: noop } });
    expect(textOf(html)).toContain("Plan comparison copy Waiting for Alex");
    expect(textOf(card({ open: false, rows: [NEEDS_YOU], person: { name: ALEX.name, isViewer: false } }))).toBe("1 subagent Waiting for Alex");
    expect(textOf(html)).not.toContain("Waiting for you");
    expect(html).not.toContain("amber");
    // Nothing of it moves for them: it isn't their turn.
    expect(html).not.toContain('data-state="working"');
    expect(buttons(html)).toContain("Plan");
    expect(card({ rows: [NEEDS_YOU] })).toContain("amber");
  });

  it("offers to finish the tasks that wait to be looked at, and Stop all only while one goes", () => {
    expect(buttons(card({ rows: [READY], finish: { count: 1, busy: false, onFinish: noop }, onStopAll: noop }))).toEqual(["1 subagent, done", "3 files changed +142 −8", "Mark done"]);
    expect(buttons(card({ finish: { count: 4, busy: false, onFinish: noop }, onStopAll: noop })).slice(-2)).toEqual(["Mark 4 done", "Stop all"]);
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
    expect(text).toContain("OpenCode · Engineering · Otterflo cloud · $1.20 · 15 min");
    // Where each may write stands whole under it.
    expect(text).toContain("/Engineering/web/src/pricing");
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

  it("shows a teammate whom it waits for, without the buttons, and nothing of a picture they can't open", () => {
    const html = decision(ASK_PERSON, SAM.userId);
    expect(textOf(html)).toContain("Waiting for Alex");
    expect(buttons(html)).toEqual([]);
    expect(html).not.toContain("Headline A");
  });

  it("asks to merge with the pull request's checks, files and lines", () => {
    const html = decision(ASK_TO_MERGE);
    const text = textOf(html);
    expect(text).toContain("Merge #482 Annual plan toggle?");
    expect(text).toContain("acme/web Checks passing 6 files +214 −31");
    expect(buttons(html)).toEqual(["Merge", "Not yet"]);
  });

  it("says why it can't merge, with Merge off, and can still be told not yet", () => {
    const html = decision(ASK_TO_MERGE_BLOCKED);
    expect(textOf(html)).toContain("Can't merge now. A required check failed: test (web).");
    expect(buttons(html)).toEqual(["Merge", "Not yet"]);
    const [merge, notYet] = [...html.matchAll(/<button[^>]*>/g)].map(([tag]) => tag);
    expect(merge).toContain('disabled=""');
    expect(notYet).not.toContain('disabled=""');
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
      "Which headline goes on the pricing page? · You chose Pay for what your team uses",
    );
  });
});

describe("the tree in the session panel", () => {
  const lead = (detail: string | null) => ({ runId: "run-lead", agentName: "Claude Code", detail, mark: null });

  it("lists the lead and its agents; the selected one by color, never weight", () => {
    const html = render(AgentsTreeView, { lead: lead("Waiting for 2 of 3 subagents"), rows: [...THREE, HIDDEN], person: alex, shownRunId: "run-DEV-13", onPick: noop });
    const text = textOf(html);
    expect(text).toContain("Claude Code Waiting for 2 of 3 subagents");
    expect(text).toContain("DEV-13 Pricing table component");
    expect(text).toContain("DEV-14 Plan comparison copy Waiting for you");
    expect(text).toContain("A run in Sales");
    const selected = html.match(/<button[^>]*aria-current="true"[^>]*>/)![0];
    expect(selected).toContain("bg-selected");
    expect(selected).not.toMatch(/font-(medium|semibold|bold)/);
    expect(render(AgentsTreeView, { lead: lead(null), rows: [], person: alex, shownRunId: "run-lead", onPick: noop })).toBe("");
  });

  it("names whom one waits for to a teammate", () => {
    const text = textOf(render(AgentsTreeView, { lead: lead(null), rows: [NEEDS_YOU], person: { name: ALEX.name, isViewer: false }, shownRunId: "run-lead", onPick: noop }));
    expect(text).toContain("Waiting for Alex");
    expect(text).not.toContain("Waiting for you");
  });

  it("indents the agents an agent started once more", () => {
    const html = render(AgentsTreeView, {
      lead: lead(null),
      rows: [WORKING],
      person: alex,
      nested: (runId, depth) => (runId === "run-DEV-13" ? createElement("li", { "data-depth": depth }, "nested") : null),
      shownRunId: "run-lead",
      onPick: noop,
    });
    expect(html).toContain('data-depth="2"');
  });
});

describe("stopping a lead's agents", () => {
  it("lists the agents a stop stops", () => {
    const text = textOf(render(StopConfirmList, { rows: [WORKING, NEEDS_YOU, HIDDEN], person: alex }));
    expect(text).toContain("DEV-13");
    expect(text).toContain("Pricing table component");
    expect(text).toContain("Plan comparison copy");
    expect(text).toContain("Waiting for you");
    expect(text).toContain("A run in Sales");
  });
});

describe("In flight", () => {
  it("draws its four sections", () => {
    const sections = inFlightSections(parseInFlightRaw(IN_FLIGHT), { cards: [], runs: [] });
    const html = render(InFlightView, { sections, logoFor, viewerName: ALEX.name, loading: false, onOpenCard: noop, onOpenLead: noop, onOpenPull: noop, onOpenFrom: noop, onOpenRun: noop });
    const text = textOf(html);
    expect(text).toContain("Needs you 3");
    expect(text).toContain("Agents at work 1");
    expect(text).toContain("Rebuild the pricing page Claude Code");
    expect(text).toContain("Waiting for 2 of 3 subagents , $1.40 of $5.00 · 22 of 60 min");
    expect(text).toContain("Pull requests 2");
    expect(text).toContain("Annual plan toggle acme/web#482 , Watching , DEV-16 Checks failing");
    expect(text).toContain("Working 3 2 in Otterflo cloud, 1 on Alex's MacBook Pro");
    expect(text).toContain("Pricing table component DEV-13 , OpenCode , Edit PricingTable.tsx");
    expect(text).toContain("Push 2 commits");
  });

  it("opens a pull request in Code where the reader has its repo, else on GitHub", () => {
    const [here, there] = parseInFlightRaw(IN_FLIGHT).pullRequests;
    const draw = (pullRequests: InFlightPullRequest[]) =>
      render(InFlightView, { sections: { ...inFlightSections(null, { cards: [], runs: [] }), pullRequests }, logoFor, viewerName: ALEX.name, loading: false, onOpenCard: noop, onOpenLead: noop, onOpenPull: noop, onOpenFrom: noop, onOpenRun: noop });
    expect(draw([here!])).not.toContain("github.com");
    expect(draw([{ ...there!, url: "https://github.com/acme/web/pull/480" }])).toContain('href="https://github.com/acme/web/pull/480"');
  });

  it("says a run waits when somebody else has to answer it, and leaves its mark still", () => {
    const raw = parseInFlightRaw({ ...IN_FLIGHT, leads: [], runs: [{ ...IN_FLIGHT.runs[1], waiting: null, currentStep: "Edit PricingTable.tsx" }] });
    const html = render(InFlightView, { sections: inFlightSections(raw, { cards: [], runs: [] }), logoFor, viewerName: ALEX.name, loading: false, onOpenCard: noop, onOpenLead: noop, onOpenPull: noop, onOpenFrom: noop, onOpenRun: noop });
    expect(textOf(html)).toContain("Waiting for an answer");
    expect(html).not.toContain('data-slot="halftone-sea"');
  });

  it("says when a section is empty", () => {
    const html = render(InFlightView, { sections: inFlightSections(null, { cards: [], runs: [] }), logoFor, viewerName: ALEX.name, loading: false, onOpenCard: noop, onOpenLead: noop, onOpenPull: noop, onOpenFrom: noop, onOpenRun: noop });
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
    expect(textOf(member)).toContain("Subagents one run may start");
    // The values alone: no switch and no menu to change them.
    expect(member).not.toMatch(/role="(switch|combobox)"|<button/);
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
