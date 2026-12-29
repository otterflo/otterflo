import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyTree } from "@/lib/tree/tree-state";
import { emptyRunView, type RunApproval, type RunView } from "../run-events";
import { cardsOf } from "../run-facts";
import type { Run } from "../types";

/* What a task's agent asks, on the task's page: a chat's own cards, from the run's events. */

vi.mock("@/shell/use-open-item", () => ({ useOpenItem: () => ({ openNode: () => undefined }) }));
vi.mock("@/lib/storage/workspace-storage", () => ({ useWorkspaceStorage: () => null, useTreeState: () => emptyTree }));
vi.mock("@/features/github/task-code", () => ({
  TaskGitPushCard: ({ approval }: { approval: RunApproval }) => createElement("div", { "data-push-card": approval.id }),
}));

const { RunCards } = await import("../run-cards");

const ALEX = { userId: "u_alex", name: "Alex Morgan" };
const SAM = { userId: "u_sam", name: "Sam Taylor" };
const content = ["# Launch FAQ", "", ...Array.from({ length: 30 }, (_, index) => `${index + 1}. Seats are billed monthly.`)].join("\n");

const RUN = {
  id: "run-1",
  agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
  startedBy: ALEX,
  status: "waiting_approval",
} as unknown as Run;

/** An approval as the API sends it: the flag for a cut input sits inside `input`. */
const approval = (input: unknown, more: Partial<RunApproval> = {}): RunApproval => ({
  id: "ap-1",
  runId: "run-1",
  tool: "write_file",
  title: "Save faq.md",
  details: "Claude Code wants to save /Marketing/faq.md.",
  input,
  requestedFor: ALEX,
  createdAt: "2026-11-23T10:00:00.000Z",
  status: "pending",
  expiresAt: null,
  resolved: null,
  ...more,
});

function cards(value: RunApproval, me = ALEX.userId): string {
  const view: RunView = { ...emptyRunView, status: "waiting_approval", approvals: [value] };
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(RunCards, { cards: cardsOf(view, true, null), run: RUN, view, me, workspaceId: "ws_1", taskId: "MKT-12" }),
    ),
  );
}

/** Each button that answers, and whether it is disabled. */
function answers(html: string): Record<string, boolean> {
  const states: Record<string, boolean> = {};
  for (const [, attributes, inner] of html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
    const text = inner!.replace(/<[^>]+>/g, "").trim();
    const label = ["Deny", "Always allow", "Allow once"].find((name) => text.startsWith(name));
    if (label) states[label] = /\sdisabled=""/.test(attributes!);
  }
  return states;
}

describe("what a task's agent asks", () => {
  it("shows the request: the path and the start of what it would save", () => {
    const html = cards(approval({ path: "/Marketing/faq.md", content }));
    expect(html).toContain("/Marketing/faq.md");
    expect(html).toContain("# Launch FAQ");
    expect(html).toContain("Show full input");
    expect(answers(html)).toEqual({ Deny: false, "Always allow": false, "Allow once": false });
    expect(html).not.toContain("Part of this input was cut");
  });

  it("withholds Allow when the API cut the input, and says so", () => {
    for (const input of [
      { path: "/Marketing/faq.md", content, inputTruncated: true },
      { note: "The input was too large to show.", inputTruncated: true },
    ]) {
      const html = cards(approval(input));
      expect(answers(html)).toEqual({ Deny: false, "Always allow": true, "Allow once": true });
      expect(html).toContain("Part of this input was cut");
      expect(html).toContain("ask Claude Code to split it up");
    }
  });

  it("offers no Always allow where the tool asks every time", () => {
    for (const tool of ["run_plugin_api", "use_secret", "save_shared"]) {
      expect(Object.keys(answers(cards(approval({ api: "notion.pages.create", input: { title: "Riley Moore: setup call" } }, { tool })))), tool).toEqual(["Allow once", "Deny"]);
    }
  });

  it("takes an input that isn't an object as an empty one", () => {
    for (const input of [null, ["ls"], "ls"]) {
      const html = cards(approval(input, { tool: "shell", title: "Run a command", details: "Run a command" }));
      expect(answers(html)).toEqual({ Deny: false, "Always allow": false, "Allow once": false });
      expect(html).not.toContain("ls</");
    }
  });

  it("has no buttons for anybody but the person it asks, and names them", () => {
    const html = cards(approval({ path: "/Marketing/faq.md", content }), SAM.userId);
    expect(answers(html)).toEqual({});
    expect(html).toContain("Alex");
    expect(html).not.toContain("Waiting for you");
  });

  it("leaves a push to the code's own card, for the person it asks", () => {
    const push = approval({ repo: "acme/web", branch: "faq" }, { tool: "git_push", title: "Push faq" });
    expect(cards(push)).toContain('data-push-card="ap-1"');
    expect(cards(push, SAM.userId)).not.toContain("data-push-card");
  });
});
