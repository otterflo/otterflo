import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalCard, ApprovalOutcomeRow } from "../approval-card";
import { approvalLabel, approvalOutcome } from "../approval-text";
import { readApprovalPlan } from "../plan";
import { PlanCard, type PlanCardProps } from "../plan-card";
import { isPlanCard, planAnswerBody, planCardView, planThenLine, readPlanCard, type PlanApproval } from "../plan-text";
import { applyRunEvents, emptyRunState } from "../run-state";
import { parseApproval, parseRunEvent, type RunEvent } from "../run-types";

/*
 * The plan card (contracts/agent-runs.md, "Plan first"): a run started plan first proposes a plan
 * and waits. What it reads from the API, who may answer it, what each answer sends, the line it
 * folds to, and how it renders (server-side, no browser). Acme's made-up pricing page.
 */

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const SUMMARY = "Move the Acme pricing page to the new template, keeping every price as it is.";
const STEPS = ["Read the current pricing page", "Copy each plan's prices into the new template", "Link the new page from the site menu"];

/** A plan card as the API sends it. */
function rawPlanCard(patch: Record<string, unknown> = {}, plan: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "ap-plan",
    runId: "run-1",
    tool: "propose_plan",
    title: "Approve the plan",
    details: "Claude Code proposes a plan.",
    input: {},
    requestedFor: ALEX,
    createdAt: "2026-12-09T10:00:00.000Z",
    status: "pending",
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: null,
    plan: { summary: SUMMARY, steps: STEPS, details: "## What I found\nThe page lives in /Marketing/site/pricing.md.", mode: "auto", answer: null, ...plan },
    ...patch,
  };
}

const card = (patch: Record<string, unknown> = {}, plan: Record<string, unknown> = {}): PlanApproval => readPlanCard(rawPlanCard(patch, plan))!;

function render(props: Partial<PlanCardProps> = {}): string {
  return renderToStaticMarkup(
    createElement(PlanCard, {
      approval: card(),
      agentName: "Claude Code",
      viewerId: ALEX.userId,
      deciding: undefined,
      changing: false,
      onChangingChange: () => {},
      onDecide: () => {},
      ...props,
    }),
  );
}

/** The markup's text: tags stripped until none is left (one pass could leave a tag behind). */
function stripTags(markup: string): string {
  let text = markup;
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(/<[^<>]*>/g, "");
  }
  return text.replace(/[<>]/g, "");
}

/** Each button's text (without its key chip) and whether it is off. */
function buttons(html: string): Array<{ text: string; disabled: boolean }> {
  return [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attributes, inner]) => ({
    text: stripTags(inner!)
      .replace(/[^A-Za-z ]+$/, "")
      .trim(),
    disabled: /\sdisabled=""/.test(attributes!) || /aria-disabled="true"/.test(attributes!),
  }));
}

const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("a plan card, as the API sends it", () => {
  it("reads the plan: its summary, steps, details, the mode after, and no answer yet", () => {
    expect(parseApproval(rawPlanCard())?.plan).toEqual({
      summary: SUMMARY,
      steps: STEPS,
      details: "## What I found\nThe page lives in /Marketing/site/pricing.md.",
      mode: "auto",
      answer: null,
    });
    expect(isPlanCard(card())).toBe(true);
  });

  it("drops blank steps and details, and a mode or answer it doesn't know", () => {
    expect(readApprovalPlan({ summary: " Tidy the brand page ", steps: ["  Read it ", " ", 4], details: "  ", mode: "turbo", answer: "maybe" })).toEqual({
      summary: "Tidy the brand page",
      steps: ["Read it"],
      details: null,
      mode: null,
      answer: null,
    });
  });

  it("isn't a plan without a summary or a step, or on any other card", () => {
    expect(readApprovalPlan(null)).toBeNull();
    expect(readApprovalPlan({ summary: " ", steps: [] })).toBeNull();
    const shell = parseApproval({ ...rawPlanCard(), tool: "shell", plan: null, input: { command: "pnpm test" } })!;
    expect(shell.plan).toBeUndefined();
    expect(isPlanCard(shell)).toBe(false);
  });

  it("keeps a card hidden from the reader hidden: no plan on it", () => {
    const hidden = parseApproval({ ...rawPlanCard(), hidden: true, sources: ["Finance"] })!;
    expect(hidden.plan).toBeUndefined();
    expect(isPlanCard(hidden)).toBe(false);
  });
});

describe("who answers a plan", () => {
  it("gives the answers to the person the run acts for", () => {
    expect(planCardView(card(), ALEX.userId)).toEqual({ state: "open", answerable: true });
  });

  it("shows anyone else whom it waits for", () => {
    expect(planCardView(card(), SAM.userId)).toEqual({ state: "open", answerable: false, waitingFor: "Alex" });
  });
});

describe("an answered plan", () => {
  it("folds to how it was answered, from the plan's own answer", () => {
    expect(planCardView(card({ status: "allowed", decision: "allow_once" }, { answer: "approved" }), ALEX.userId)).toEqual({
      state: "answered",
      answer: "approved",
      line: "Plan approved",
    });
    expect(planCardView(card({ status: "denied", decision: "deny", message: "Keep the old\nmenu link too" }, { answer: "changed" }), SAM.userId)).toEqual({
      state: "answered",
      answer: "changed",
      line: "Changes asked: Keep the old menu link too",
    });
    expect(planCardView(card({ status: "denied", decision: "deny" }, { answer: "canceled" }), ALEX.userId)).toEqual({
      state: "answered",
      answer: "canceled",
      line: "Plan canceled",
    });
  });

  it("reads the answer from its status and words when the plan doesn't say", () => {
    expect(planCardView(card({ status: "allowed", decision: "always_allow" }), ALEX.userId)).toMatchObject({ answer: "approved", line: "Plan approved" });
    expect(planCardView(card({ status: "denied", decision: "deny", message: "Do the menu first" }), ALEX.userId)).toMatchObject({ answer: "changed", line: "Changes asked: Do the menu first" });
    expect(planCardView(card({ status: "denied", decision: "deny" }), ALEX.userId)).toMatchObject({ answer: "canceled", line: "Plan canceled" });
  });

  it("says when nobody answered in time, or the run ended first", () => {
    expect(planCardView(card({ status: "expired" }), ALEX.userId)).toEqual({ state: "answered", answer: null, line: "Nobody answered in time" });
    expect(planCardView(card(), ALEX.userId, { expired: true })).toEqual({ state: "answered", answer: null, line: "Nobody answered in time" });
    expect(planCardView(card({ status: "canceled" }), ALEX.userId)).toEqual({ state: "answered", answer: null, line: "The run ended first" });
  });

  it("is named by its plan in lists, and says how it ended there too", () => {
    expect(approvalLabel(card())).toBe(`Plan: ${SUMMARY}`);
    expect(approvalLabel(card({}, { summary: "", steps: ["Read the pricing page"] }))).toBe("Plan: Read the pricing page");
    expect(approvalOutcome(card({ status: "denied", message: "Do the menu first" }, { answer: "changed" }), ALEX, ALEX.userId)).toBe("Changes asked: Do the menu first");
    expect(approvalOutcome(card({ status: "allowed" }, { answer: "approved" }), SAM, ALEX.userId)).toBe("Plan approved");
  });
});

describe("the mode after the plan", () => {
  it("names it as the run pickers do", () => {
    expect(planThenLine("auto")).toBe("Then works in Auto");
    expect(planThenLine("ask_before_changes")).toBe("Then works in Ask before changes");
    expect(planThenLine("accept_edits")).toBe("Then works in Accept edits");
    expect(planThenLine("full_access")).toBe("Then works in Full access");
    expect(planThenLine(null)).toBeNull();
    expect(planThenLine("toString")).toBeNull();
  });
});

describe("what each answer sends", () => {
  it("approves once, denies with what to change, or denies and cancels", () => {
    expect(planAnswerBody("approve")).toEqual({ decision: "allow_once" });
    expect(planAnswerBody("change", "  Keep the old menu link too ")).toEqual({ decision: "deny", message: "Keep the old menu link too" });
    expect(planAnswerBody("cancel")).toEqual({ decision: "deny", cancel: true });
  });

  it("sends no change without words: the API refuses a plan's denial without a message", () => {
    expect(planAnswerBody("change", "   ")).toBeNull();
    expect(planAnswerBody("change")).toBeNull();
  });
});

describe("a plan in a run's events", () => {
  const events = (raw: Array<[string, Record<string, unknown>]>) =>
    raw.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })).filter((event): event is RunEvent => event !== null);

  it("reads the plan's answer on approval.resolved, and the run leaving planning", () => {
    expect(parseRunEvent("approval.resolved", { seq: 4, approvalId: "ap-plan", status: "allowed", decision: "allow_once", by: ALEX, planAnswer: "approved" })).toEqual({
      type: "approval.resolved",
      seq: 4,
      approvalId: "ap-plan",
      status: "allowed",
      decision: "allow_once",
      by: ALEX,
      message: null,
      planAnswer: "approved",
    });
    expect(parseRunEvent("approval.resolved", { seq: 4, approvalId: "ap-1", status: "denied", decision: "deny", by: ALEX })).not.toHaveProperty("planAnswer");
    expect(parseRunEvent("run.plan_approved", { seq: 5, mode: "auto", by: ALEX })).toEqual({ type: "run.plan_approved", seq: 5, mode: "auto", by: ALEX });
  });

  it("folds the card to the changes asked, and leaves planning once a plan is approved", () => {
    const run = { id: "run-1", planFirst: true, planStatus: "planning", mode: "auto" } as never;
    const state = applyRunEvents(
      emptyRunState("run-1"),
      events([
        ["run.started", { run }],
        ["approval.requested", { approval: rawPlanCard() }],
        ["approval.resolved", { approvalId: "ap-plan", status: "denied", decision: "deny", by: ALEX, message: "Keep the old menu link too", planAnswer: "changed" }],
        ["approval.requested", { approval: rawPlanCard({ id: "ap-plan-2" }, { steps: [...STEPS, "Keep the old link"] }) }],
        ["approval.resolved", { approvalId: "ap-plan-2", status: "allowed", decision: "allow_once", by: ALEX, planAnswer: "approved" }],
        ["run.plan_approved", { mode: "auto", by: ALEX }],
      ]),
    );
    expect(state.approvals["ap-plan"]).toMatchObject({ status: "denied", message: "Keep the old menu link too", plan: { answer: "changed" } });
    expect(state.approvals["ap-plan-2"]?.plan?.answer).toBe("approved");
    expect(state.run).toMatchObject({ planFirst: true, planStatus: "approved", mode: "auto" });
    expect(state.status).toBe("running");

    const folded = renderToStaticMarkup(createElement(ApprovalOutcomeRow, { approval: state.approvals["ap-plan"]!, by: ALEX, viewerId: ALEX.userId }));
    expect(textOf(folded)).toContain("Changes asked: Keep the old menu link too");
    expect(textOf(folded)).toContain(SUMMARY);
    expect(textOf(renderToStaticMarkup(createElement(ApprovalOutcomeRow, { approval: state.approvals["ap-plan-2"]!, by: ALEX, viewerId: ALEX.userId })))).toContain(
      "Plan approved",
    );
  });
});

describe("the plan card, as it renders", () => {
  it("shows the plan with its steps in order, the mode after, and the three answers", () => {
    const html = render();
    const text = textOf(html);
    expect(text).toContain("Claude Code has a plan");
    expect(text).toContain("Then works in Auto");
    expect(text).toContain(SUMMARY);
    expect(html).toMatch(/<ol[^>]*aria-label="Steps"/);
    expect([...html.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map(([, inner]) => textOf(inner!).trim())).toEqual(STEPS);
    expect(buttons(html)).toEqual([
      { text: "Details", disabled: false },
      { text: "Cancel", disabled: false },
      { text: "Change plan", disabled: false },
      { text: "Approve plan", disabled: false },
    ]);
    // The details stay folded until opened.
    expect(text).not.toContain("What I found");
  });

  it("has no Details without details, and counts down while it can expire", () => {
    const html = render({ approval: card({ expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() }, { details: null }) });
    expect(buttons(html).map((button) => button.text)).toEqual(["Cancel", "Change plan", "Approve plan"]);
    expect(textOf(html)).toMatch(/\d:\d\d left/);
  });

  it("is read-only for anyone else: whom it waits for, no answers", () => {
    const html = render({ viewerId: SAM.userId });
    expect(textOf(html)).toContain("Waiting for Alex");
    expect(buttons(html).map((button) => button.text)).toEqual(["Details"]);
  });

  it("opens the field for what to change: Send waits for words, Back closes it", () => {
    const html = render({ changing: true });
    expect(html).toContain('placeholder="Tell Claude Code what to change"');
    expect(buttons(html)).toEqual([
      { text: "Details", disabled: false },
      { text: "Back", disabled: false },
      { text: "Send", disabled: true },
    ]);
  });

  it("holds the other answers while one is on its way", () => {
    const answers = buttons(render({ deciding: "allow_once" })).filter((button) => button.text !== "Details");
    expect(answers.map((button) => [button.text, button.disabled])).toEqual([
      ["Cancel", true],
      ["Change plan", true],
      // Loading: it shows busy, and takes no second click.
      ["Approve plan", true],
    ]);
  });

  it("folds once its time ran out", () => {
    const html = render({ approval: card({ expiresAt: "2026-12-09T09:00:00.000Z" }) });
    expect(textOf(html)).toContain("Nobody answered in time");
    expect(buttons(html)).toEqual([]);
  });

  it("is what an approval card shows for a plan", () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalCard, {
        approval: card(),
        agent: { id: "claude-code" },
        agentName: "Claude Code",
        viewerId: ALEX.userId,
        deciding: undefined,
        denying: true,
        onDenyingChange: () => {},
        onDecide: () => {},
      }),
    );
    expect(textOf(html)).toContain("Claude Code has a plan");
    // The chat's ⌘⌫ (Deny's key) opens the field for what to change.
    expect(html).toContain('placeholder="Tell Claude Code what to change"');
  });
});
