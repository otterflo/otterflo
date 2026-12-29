import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/api/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree } from "@/test/fixtures";
import { chatTimeline } from "@/features/chats/timeline";
import { Reports } from "../agent-row";
import { AgentsCardView } from "../agents-card";
import { applySwarmEvent } from "../events";
import { ALEX, HIDDEN, READY, WORKING } from "../fixtures";
import {
  endedCount,
  hiddenReportsText,
  isReportMessage,
  isStartStep,
  leadReports,
  readReport,
  reportHeading,
  reportsText,
  splitAroundAgents,
  startPieceIndex,
} from "../reports";

const tree = loadTree(emptyTree, fullTree());
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => tree,
}));

const message = (overrides: Partial<Message> & Pick<Message, "id">): Message => ({
  chatId: "chat-1",
  role: "assistant",
  content: "",
  attachments: [],
  author: { userId: ALEX.userId, agent: { id: "opencode", name: "OpenCode" }, name: ALEX.name },
  runId: "run-lead",
  createdAt: "2026-12-06T10:00:00.000Z",
  source: "post",
  model: null,
  report: null,
  ...overrides,
});

const report = (id: string, helper: string, runId: string, at: string, content: string, status: "finished" | "failed" | "stopped" = "finished"): Message =>
  message({
    id,
    content,
    createdAt: at,
    source: "report",
    report: { helper, runId, status, task: { id: helper, title: "Pricing table component", team: "Engineering" } },
  });

/** What a reader who can't see the agent's task, or open what its run used, gets. */
const hiddenReport = (id: string, team: string): Message =>
  message({ id, source: "report", hidden: true, sources: [team], dataSources: [], report: { hidden: true, team }, createdAt: "2026-12-06T10:30:00.000Z" });

describe("reports of the agents a chat run started", () => {
  it("read as reports, and only reports", () => {
    expect(readReport(report("m1", "DEV-13", "run-13", "2026-12-06T10:20:00.000Z", "Built the table."))).toEqual({
      id: "m1",
      helper: "DEV-13",
      runId: "run-13",
      status: "finished",
      task: { id: "DEV-13", title: "Pricing table component", team: "Engineering" },
      text: "Built the table.",
      at: "2026-12-06T10:20:00.000Z",
    });
    expect(readReport(message({ id: "m2", content: "I'll split this up." }))).toBeNull();
    expect(isReportMessage(message({ id: "m3" }))).toBe(false);
    // A report from a server that left its facts out isn't trusted.
    expect(readReport(message({ id: "m4", source: "report", report: { helper: "", runId: "r", status: "finished", task: { id: "", title: "", team: "" } } }))).toBeNull();
  });

  it("follow the hidden-row rule: a reader who can't see the agent's task gets its team only, never its words", () => {
    const hidden = readReport(hiddenReport("m5", "Sales"));
    expect(hidden).toEqual({ id: "m5", hidden: true, team: "Sales", at: "2026-12-06T10:30:00.000Z" });
    // A report the API hid without saying its team still reads as hidden.
    expect(readReport(message({ id: "m6", source: "report", hidden: true, content: "" }))).toMatchObject({ hidden: true, team: "" });

    const folded = leadReports([report("m1", "DEV-13", "run-13", "2026-12-06T10:20:00.000Z", "Built the table."), hiddenReport("m5", "Sales")]);
    expect([...folded.byHelper.keys()]).toEqual(["DEV-13"]);
    expect(folded.hidden).toBe(1);

    const html = renderToStaticMarkup(
      createElement(AgentsCardView, {
        leadAgent: "Claude Code",
        rows: [WORKING, HIDDEN],
        person: { name: ALEX.name, isViewer: true },
        open: true,
        onToggle: () => undefined,
        pool: null,
        reports: folded,
      }),
    );
    // The agent the reader sees has its report, folded; the hidden run says only its team.
    expect(html).toMatch(/aria-expanded="false"[^>]*>Report</);
    expect(html).toContain("A run in Sales");
    expect(html).toContain("1 report is hidden from you");
    expect(html).not.toContain("Built the table.");
  });

  it("fold under their agent, one per run, oldest first", () => {
    const folded = leadReports([
      report("m3", "DEV-13", "run-13b", "2026-12-06T11:00:00.000Z", "Second try worked."),
      report("m1", "DEV-13", "run-13", "2026-12-06T10:20:00.000Z", "Tests failed.", "failed"),
      report("m2", "DEV-15", "run-15", "2026-12-06T10:40:00.000Z", "Prices match."),
      // The same run twice (a page read again): once.
      report("m1-again", "DEV-13", "run-13", "2026-12-06T10:20:00.000Z", "Tests failed.", "failed"),
    ]);
    expect(folded.byHelper.get("DEV-13")?.map((each) => each.runId)).toEqual(["run-13", "run-13b"]);
    expect(folded.byHelper.get("DEV-15")?.map((each) => each.text)).toEqual(["Prices match."]);
    expect(leadReports([]).byHelper.size).toBe(0);
    expect(leadReports(undefined).hidden).toBe(0);

    const runs = folded.byHelper.get("DEV-13")!;
    expect(runs.map((each, index) => reportHeading(each, index, runs.length))).toEqual(["Run 1 · Failed", "Run 2"]);
    expect(reportHeading({ status: "finished" }, 0, 1)).toBe("Report");
    expect(reportHeading({ status: "stopped" }, 0, 1)).toBe("Report · Stopped");
    const fold = renderToStaticMarkup(createElement(Reports, { reports: runs }));
    expect(fold).toContain("Tests failed.");
    expect(fold).toContain("Second try worked.");
    expect(fold).toContain("Run 1 · Failed");
  });

  it("name the button that opens them", () => {
    expect(reportsText(0)).toBeNull();
    expect(reportsText(1)).toBe("Report");
    expect(reportsText(2)).toBe("2 reports");
  });

  it("say how many are hidden", () => {
    expect(hiddenReportsText(0)).toBeNull();
    expect(hiddenReportsText(1)).toBe("1 report is hidden from you");
    expect(hiddenReportsText(3)).toBe("3 reports are hidden from you");
  });

  it("stay out of the lead's own posts in the chat's history", () => {
    const person = message({ id: "u1", role: "user", source: null, author: { userId: ALEX.userId, agent: null, name: ALEX.name }, createdAt: "2026-12-06T09:59:00.000Z" });
    const items = chatTimeline([
      person,
      message({ id: "p1", content: "Starting 2 agents.", createdAt: "2026-12-06T10:00:00.000Z", author: { userId: ALEX.userId, agent: { id: "claude-code", name: "Claude Code" }, name: ALEX.name } }),
      report("m1", "DEV-13", "run-13", "2026-12-06T10:20:00.000Z", "Built the table."),
      message({ id: "p2", content: "Kept the table; asked DEV-15 again.", createdAt: "2026-12-06T10:45:00.000Z", author: { userId: ALEX.userId, agent: { id: "claude-code", name: "Claude Code" }, name: ALEX.name } }),
    ]);
    const run = items.find((item) => item.kind === "run");
    expect(run && run.kind === "run" ? run.replies.map((reply) => reply.id) : null).toEqual(["p1", "p2"]);
    expect(run && run.kind === "run" ? run.reports.map((each) => each.id) : null).toEqual(["m1"]);
  });
});

describe("the agents card's place among a lead's posts", () => {
  it("comes after the posts from before its first agent started; the lead's reply after a wake reads below it", () => {
    const posts = [
      { id: "p1", createdAt: "2026-12-06T10:00:00.000Z" },
      { id: "p2", createdAt: "2026-12-06T10:45:00.000Z" },
    ];
    const live = applySwarmEvent(applySwarmEvent(undefined, { type: "helper.started", seq: 3, helper: WORKING, at: Date.parse("2026-12-06T10:01:00.000Z") }), {
      type: "helper.started",
      seq: 4,
      helper: READY,
      at: Date.parse("2026-12-06T10:02:00.000Z"),
    });
    expect(live.startedAt).toBe(Date.parse("2026-12-06T10:01:00.000Z"));
    expect(splitAroundAgents(posts, live.startedAt ?? null)).toEqual({ before: [posts[0]], after: [posts[1]] });
    // Its events don't say yet: every post first, then the card, as before.
    expect(splitAroundAgents(posts, null)).toEqual({ before: posts, after: [] });
  });

  it("comes after the work line that started agents in a run without posts", () => {
    const step = (name: string) => ({ kind: "step", step: { tool: { name } } });
    expect(
      startPieceIndex([
        { kind: "text" },
        { kind: "work", line: { items: [step("read_file")] } },
        { kind: "work", line: { items: [step("read_file"), { kind: "group", steps: [{ tool: { name: "mcp__otterflo__start_helpers" } }] }] } },
        { kind: "work", line: { items: [step("start_helpers")] } },
      ]),
    ).toBe(2);
    expect(startPieceIndex([{ kind: "work", line: { items: [step("read_file")] } }])).toBe(-1);
    expect(isStartStep({ name: "start_helpers" })).toBe(true);
    expect(isStartStep({ name: "otterflo:start_helpers" })).toBe(true);
    expect(isStartStep({ name: "start_helpers_later" })).toBe(false);
    expect(isStartStep(null)).toBe(false);
  });

  it("knows when another agent ended, so the chat reads its new report", () => {
    expect(endedCount([{ state: "working" }, { state: "finished" }, { state: "failed" }, { state: "stopped" }, { state: null }])).toBe(3);
  });
});
