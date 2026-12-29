import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { AgentEntry } from "@/lib/agents";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#task", className }, children),
}));

const { RunGroupCard, SkippedReasons } = await import("../run-groups");
const { SelectionBarView, RunButton } = await import("../batch-bar");
const { batchContext } = await import("../agent-picker");
const { runKeys } = await import("../batch-runs");
const { githubKeys } = await import("@/features/github/api");
const { workingWord } = await import("@/features/chats/working-words");

const MAC = { where: "mac:m1", kind: "mac" as const, name: "Alex's MacBook Pro", billing: { model: "plan" as const, compute: "own" as const } };
const CLOUD = { where: "cloud", kind: "cloud" as const, name: "Otterflo cloud", billing: { model: "keys" as const, compute: "otterflo" as const } };

const run = (id: string, taskId: string, extra: Record<string, unknown> = {}) => ({
  id,
  taskId,
  status: "running",
  agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
  location: CLOUD,
  sandbox: null,
  waiting: null,
  ...extra,
});

const group = {
  id: "g1",
  startedAt: "2026-12-03T12:00:00Z",
  entries: [
    { runId: "r1", taskId: "ENG-12", title: "Add CSV export to orders" },
    { runId: "r2", taskId: "ENG-14", title: "Fix the login redirect loop" },
    { runId: "r3", taskId: "ENG-15", title: "Paginate the audit log" },
  ],
  skipped: [],
};

function render(element: ReactElement, seed?: (client: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  seed?.(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const seeded = (client: QueryClient) => {
  client.setQueryData(runKeys.run("ws_1", "r1"), run("r1", "ENG-12", { location: MAC }));
  client.setQueryData(runKeys.run("ws_1", "r2"), run("r2", "ENG-14", { status: "waiting_approval", location: MAC }));
  client.setQueryData(runKeys.run("ws_1", "r3"), run("r3", "ENG-15", { status: "finished" }));
  client.setQueryData(githubKeys.taskBranches("ws_1", "ENG-15"), [
    { mountId: "m1", repo: "acme/web", path: "/Development/web", branch: "otterflo/ENG-15", baseBranch: "main", pushedSha: null, pushedAt: null, pullRequest: { number: 491, url: "https://github.com/acme/web/pull/491", title: "Paginate", state: "open", draft: false, headSha: null, mergedAt: null } },
  ]);
};

const props = { group, workspaceId: "ws_1", workspaceName: "Acme", onDismiss: () => undefined, onMoved: () => undefined };
const checkboxes = (html: string) => html.match(/role="checkbox"/g)?.length ?? 0;

describe("the board's group of runs (\"One view of them\")", () => {
  it("says how many started, where, and how they are doing", () => {
    const html = render(createElement(RunGroupCard, props), seeded);
    expect(html).toContain("3 runs started · 2 on Alex&#x27;s MacBook Pro, 1 in Otterflo cloud");
    expect(html).toContain("1 working · 1 waiting · 1 done");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("ENG-12");
  });

  it("opened: each run with its task, place, state and pull request; working or waiting ones can be picked", () => {
    const html = render(createElement(RunGroupCard, { ...props, defaultOpen: true }), seeded);
    for (const text of ["ENG-12", "Add CSV export to orders", "on Alex&#x27;s MacBook Pro", "in Otterflo cloud", "Waiting for you", "Done", "#491"]) {
      expect(html).toContain(text);
    }
    // The working run says its otter word, and "Working" to screen readers.
    expect(html).toContain(`<span aria-hidden="true">${workingWord("r1")}</span><span class="sr-only">Working</span>`);
    expect(checkboxes(html)).toBe(2);
    expect(html).toContain("Pick runs that are working or waiting to move them");
    expect(html).toContain("Pick all");
  });

  it("with runs picked, Move to… moves that many", () => {
    const html = render(createElement(RunGroupCard, { ...props, defaultOpen: true, defaultPicked: ["r1", "r2", "r3"] }), seeded);
    // A finished run can't be picked, whatever was asked.
    expect(html).toContain("2 picked");
    expect(html).toContain("Move to…");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Move to…/);
  });

  it("before the runs load, the line still counts them", () => {
    const html = render(createElement(RunGroupCard, props));
    expect(html).toContain("3 runs started");
  });

  it("lists why tasks were skipped once opened", () => {
    const items = [{ key: "ENG-9", label: "ENG-9", title: "Upgrade the queue client", reason: "An agent is already working on this task." }];
    expect(renderToStaticMarkup(createElement(SkippedReasons, { items }))).toContain("Why one was skipped");
    const open = renderToStaticMarkup(createElement(SkippedReasons, { items, initiallyOpen: true }));
    expect(open).toContain("Hide why");
    expect(open).toContain("An agent is already working on this task.");
  });
});

describe("the selection bar", () => {
  it("counts the selected tasks, says the cap past 20, and offers Run and Clear", () => {
    const bar = (count: number) => renderToStaticMarkup(createElement(SelectionBarView, { count, onClear: () => undefined, children: createElement(RunButton) }));
    expect(bar(3)).toContain("3 selected");
    expect(bar(3)).not.toContain("first 20");
    expect(bar(24)).toContain("Run takes the first 20");
    expect(bar(3)).toContain(">Run</button>");
    expect(bar(3)).toContain("Clear");
  });

  it("offers agents that run only, as a batch can't assign an assistant", () => {
    const agent = (id: string, kind: string) => ({ id, kind }) as unknown as AgentEntry;
    const context = { agents: [agent("claude-code", "coding"), agent("cursor", "mcp")], defaultAgent: "cursor" } as unknown as Parameters<typeof batchContext>[0];
    const batch = batchContext(context);
    expect(batch.agents.map((each) => each.id)).toEqual(["claude-code"]);
    expect(batch.defaultAgent).toBeNull();
  });
});
