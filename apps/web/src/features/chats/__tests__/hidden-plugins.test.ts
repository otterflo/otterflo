import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { approvalLabel } from "../approval-text";
import { HiddenAnswer } from "../hidden-line";
import { hiddenReason, hiddenPlaces } from "../hidden-text";
import { applyRunEvents, emptyRunState, runEndParts } from "../run-state";
import { parseApproval, parseRunEvent } from "../run-types";
import { applyRunEvent as applyTaskRunEvent, emptyRunView } from "@/features/tasks/run-events";

/*
 * App accounts in shared chats (contracts/chat-sharing.md, "Plugins"): what an agent read through
 * an account the reader couldn't use arrives hidden, naming the account; and a write card that
 * waits past its call's hold stays open for its person while the run goes on.
 */

const sam = { userId: "u-sam", name: "Sam Taylor" };
const parse = (events: ReadonlyArray<readonly [string, Record<string, unknown>]>) =>
  events.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })!);

describe("parts hidden by an app account", () => {
  it("name the account, with the Plugins mark and their own words", () => {
    const html = renderToStaticMarkup(createElement(HiddenAnswer, { sources: [], dataSources: [], plugins: ["sam@acme.example"] }));
    expect(html).toContain("sam@acme.example");
    expect(html).toContain("It used");
    expect(hiddenReason(hiddenPlaces([], [], ["sam@acme.example"]))).toEqual({ lead: "It used", tail: "which you can't use" });
    expect(hiddenReason(hiddenPlaces(["Finance"], [], ["sam@acme.example"]))).toEqual({ lead: "It used", tail: ", which you can't see in full" });
  });

  it("in a run's steps, text, cards and end", () => {
    const state = applyRunEvents(
      emptyRunState("run-1"),
      parse([
        ["step.started", { stepId: "s1", hidden: true, plugin: "sam@acme.example" }],
        ["step.finished", { stepId: "s1", status: "ok", hidden: true, plugin: "sam@acme.example" }],
        ["step.started", { stepId: "s2", hidden: true, unplaced: true }],
        ["message.delta", { hidden: true, sources: [], dataSources: [], plugins: ["sam@acme.example"] }],
        ["message.completed", { messageId: "m1", hidden: true, sources: [], dataSources: [], plugins: ["sam@acme.example"] }],
        ["approval.requested", { approval: { id: "a1", runId: "run-1", requestedFor: sam, status: "pending", hidden: true, sources: [], dataSources: [], plugins: ["sam@acme.example"] } }],
        ["run.finished", { status: "finished", summary: null, changedFiles: [], conflicts: [], hidden: true, sources: [], dataSources: [], plugins: ["sam@acme.example"] }],
      ]),
    );
    const steps = state.blocks.flatMap((block) => (block.kind === "steps" ? block.steps : []));
    expect(steps.map((step) => [step.hidden, step.hiddenKind, step.title])).toEqual([
      ["sam@acme.example", "plugin", ""],
      ["", "unplaced", ""],
    ]);
    const text = state.blocks.find((block) => block.kind === "text");
    expect(text).toMatchObject({ text: "", completed: true, hidden: [], hiddenPlugins: ["sam@acme.example"] });
    expect(approvalLabel(state.approvals.a1!)).toContain("sam@acme.example");
    expect(runEndParts(state)).toMatchObject({ summary: null, hidden: [], hiddenPlugins: ["sam@acme.example"] });
  });

  it("a hidden card drops what a write would send", () => {
    const card = parseApproval({ id: "a1", runId: "run-1", requestedFor: sam, status: "pending", hidden: true, sources: [], plugins: ["sam@acme.example"], plugin: { account: { id: "x" }, preview: { kind: "email" } } });
    expect(card).toMatchObject({ hidden: true, plugins: ["sam@acme.example"], title: "", input: {} });
    expect(card).not.toHaveProperty("plugin");
  });
});

describe("a write card that waits past its call's hold", () => {
  const plugin = { account: { id: "acc-1", provider: "imap", providerName: "Email (IMAP)", name: "sam@acme.example" }, preview: { kind: "email", to: ["riley@globex.example"] }, items: 1 };
  const waiting = parse([
    ["run.started", { run: null }],
    ["approval.requested", { approval: { id: "a1", runId: "run-1", tool: "run_plugin_api", title: "Send this email to riley@globex.example?", requestedFor: sam, status: "pending", plugin } }],
    ["approval.resolved", { approvalId: "a1", status: "waiting", decision: null, by: null }],
  ]);

  it("stays open for its person in a chat, the run going on, and isn't canceled when the run ends", () => {
    const held = applyRunEvents(emptyRunState("run-1"), waiting.slice(0, 2));
    expect(held.status).toBe("waiting_approval");
    const state = applyRunEvents(held, waiting.slice(2));
    expect(state.status).toBe("running");
    expect(state.approvals.a1).toMatchObject({ status: "pending", plugin: { waiting: true } });
    const ended = applyRunEvents(state, parse([["run.finished", { status: "finished", summary: "Done.", changedFiles: [], conflicts: [] }]]).map((event) => ({ ...event, seq: 4 })));
    expect(ended.approvals.a1!.status).toBe("pending");
  });

  it("stays open in a task's activity too", () => {
    let view = emptyRunView;
    view = applyTaskRunEvent(view, "run.started", { seq: 1 });
    view = applyTaskRunEvent(view, "approval.requested", { seq: 2, approval: { id: "a1", runId: "run-1", tool: "run_plugin_api", title: "Send?", requestedFor: sam, status: "pending", plugin } });
    expect(view.status).toBe("waiting_approval");
    view = applyTaskRunEvent(view, "approval.resolved", { seq: 3, approvalId: "a1", status: "waiting", decision: null });
    expect(view.status).toBe("running");
    expect(view.approvals[0]).toMatchObject({ resolved: null, plugin: { waiting: true } });
    view = applyTaskRunEvent(view, "run.finished", { seq: 4, status: "finished", summary: "Done." });
    expect(view.approvals[0]!.resolved).toBeNull();
  });
});
