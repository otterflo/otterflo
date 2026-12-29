import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { taskBranchFacts } from "@/features/code/branch-view";
import { BranchChecks } from "@/features/code/change-checks";
import { ApiError } from "@/lib/http/errors";
import { atTime, pageTime } from "@/lib/time";
import type { RunApproval, RunView } from "@/features/tasks/run-events";
import type { Run } from "@/features/tasks/types";
import { githubKeys } from "../api";
import { GitPushBody } from "../push-body";
import { CheckFailedCard, CodeCard, GitPushApprovalCard, PushedRow, TaskCodeCard, waitingPush } from "../task-code";
import type { TaskBranch } from "../types";

const now = new Date("2026-11-27T12:00:00Z");
const push = {
  repo: "acme/web",
  branch: "otterflo/ENG-12-csv-export",
  commits: [
    { sha: "a".repeat(40), subject: "Add orders to CSV, with safe quoting" },
    { sha: "b".repeat(40), subject: "Add the Export button to Orders" },
    { sha: "c".repeat(40), subject: "Test names with commas" },
  ],
  commitCount: 3,
  files: ["src/export/csv.ts", "src/orders.ts", "tests/csv.test.ts"],
  fileCount: 3,
  forced: false,
};
const approval = {
  id: "ap1",
  runId: "r1",
  tool: "git_push",
  title: "Push 3 commits to otterflo/ENG-12-csv-export",
  details: "Claude Code wants to push 3 commits to acme/web on GitHub.",
  input: push,
  requestedFor: { userId: "u1", name: "Alex Morgan" },
  createdAt: "2026-11-27T11:58:00Z",
  status: "pending",
  expiresAt: "2026-11-27T12:03:00Z",
  resolved: null,
} as unknown as RunApproval;
const run = {
  id: "r1",
  agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
  model: { provider: "anthropic", id: "claude-opus-5-5" },
  startedBy: { userId: "u1", name: "Alex Morgan" },
  status: "finished",
} as unknown as Run;
const notPushed: TaskBranch = {
  mountId: "m1",
  repo: "acme/web",
  path: "/Development/web",
  branch: "otterflo/ENG-12-csv-export",
  baseBranch: "main",
  pushedSha: null,
  pushedAt: null,
  pullRequest: null,
};
const pullRequest = { number: 482, url: "https://github.com/acme/web/pull/482", title: "Add CSV export to orders", state: "open" as const, draft: false, headSha: "d".repeat(40), mergedAt: null };
const failedChecks = [
  { name: "tests", status: "completed", conclusion: "failure", url: "https://github.com/acme/web/runs/1", completedAt: "2026-11-27T11:58:00Z", summary: '× orders.test.ts › totals for 3 items\nexpected "19.99" · got "19.989999"' },
  { name: "lint", status: "completed", conclusion: "success", url: null },
  { name: "build", status: "completed", conclusion: "success", url: null },
  { name: "types", status: "completed", conclusion: "success", url: null },
];
const pushed: TaskBranch = { ...notPushed, pushedSha: "d".repeat(40), pushedAt: "2026-11-27T11:56:00Z", pullRequest, commitsAhead: 3, checks: failedChecks };
const live = (approvals: RunApproval[]): RunView => ({ approvals, ended: false, status: "waiting_approval" }) as unknown as RunView;

function render(element: ReactElement, seed?: (client: QueryClient) => void): string {
  // No refetch on mount, so a query seeded with an error renders as one.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  seed?.(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const link = { href: "/code", onOpen: () => undefined, address: "/code" };
const linksOf = () => ({ change: link, code: link });
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ").trim();

function buttons(html: string): string[] {
  return [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(([, inner]) => inner!.replace(/<[^>]+>/g, "").trim());
}

describe("the push card", () => {
  it("asks to push and open a pull request, with branch → base, the commits, the rule and the files", () => {
    const html = render(createElement(GitPushApprovalCard, { approval, run, workspaceId: "ws_1", branch: notPushed }));
    expect(html).toContain("Push 3 commits and open a pull request?");
    expect(html).toContain("Claude Code");
    expect(html).toContain("Claude Code pushes to acme/web on GitHub");
    expect(html).toContain("otterflo/ENG-12-csv-export");
    expect(html).toMatch(/aria-label="into"[\s\S]*main/);
    for (const commit of push.commits) expect(html).toContain(commit.subject);
    expect(html).toContain("Rule: pushing asks a person");
    expect(html).toContain("3 files");
    expect(buttons(html).map((label) => label.replace(/[⌘⌫↵]/g, "").trim())).toEqual(["Push and open", "See the changes", "Not now"]);
  });

  it("pushes to the pull request that is there already", () => {
    const html = render(createElement(GitPushApprovalCard, { approval, run, workspaceId: "ws_1", branch: { ...notPushed, pullRequest } }));
    expect(html).toContain("Push 3 commits to #482?");
    expect(buttons(html)[0]).toMatch(/^Push/);
    expect(buttons(html)[0]).not.toContain("open");
  });

  it("can't be allowed when the input was cut", () => {
    const cut = { ...approval, input: { ...push, inputTruncated: true } } as RunApproval;
    const html = render(createElement(GitPushApprovalCard, { approval: cut, run, workspaceId: "ws_1", branch: notPushed }));
    expect(html).toContain("couldn&#x27;t be shown");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*?Push and open/);
  });

  it("shows the lines when the runner sends them", () => {
    const html = renderToStaticMarkup(createElement(GitPushBody, { push: { ...push, additions: 142, deletions: 8 } }));
    expect(html).toContain("+142");
    expect(html).toContain("−8");
  });

  it("finds the push waiting in the live run, for its repo", () => {
    expect(waitingPush(live([approval]), "acme/web")?.commitCount).toBe(3);
    expect(waitingPush(live([approval]), "acme/api")).toBeNull();
    expect(waitingPush(live([{ ...approval, resolved: { status: "allowed", decision: "allow_once" } } as RunApproval]), "acme/web")).toBeNull();
  });
});

describe("the task's Code card", () => {
  it("shows nothing while it loads, or for a task without code", () => {
    expect(render(createElement(TaskCodeCard, { workspaceId: "ws_1", taskId: "ENG-12", live: null }))).toBe("");
    const empty = render(createElement(TaskCodeCard, { workspaceId: "ws_1", taskId: "ENG-12", live: null }), (client) =>
      client.setQueryData(githubKeys.taskBranches("ws_1", "ENG-12"), []),
    );
    expect(empty).toBe("");
  });

  it("says the branch didn't load, with Try again", () => {
    const html = render(createElement(TaskCodeCard, { workspaceId: "ws_1", taskId: "ENG-12", live: null }), (client) => {
      const query = client.getQueryCache().build(client, { queryKey: githubKeys.taskBranches("ws_1", "ENG-12") });
      query.setState({ status: "error", error: new Error("boom"), fetchStatus: "idle" });
    });
    expect(html).toContain("The task&#x27;s branch didn&#x27;t load.");
    expect(buttons(html)).toEqual(["Try again"]);
  });

  it("says GitHub isn't set up on a server without the route, and that it couldn't be reached on a 503, instead of nothing", () => {
    const failing = (error: Error) =>
      render(createElement(TaskCodeCard, { workspaceId: "ws_1", taskId: "ENG-12", live: null }), (client) => {
        const query = client.getQueryCache().build(client, { queryKey: githubKeys.taskBranches("ws_1", "ENG-12") });
        query.setState({ status: "error", error, fetchStatus: "idle" });
      });
    const notBuilt = failing(new ApiError("api", 405, "method_not_allowed", "Method not allowed"));
    expect(notBuilt).toContain("GitHub isn&#x27;t set up on this server.");
    expect(buttons(notBuilt)).toEqual([]);
    // Outside a workspace GitHub's status can't be read: a 503 reads as out of reach.
    const unreachable = failing(new ApiError("api", 503, "unavailable", "GitHub can't be reached right now."));
    expect(unreachable).toContain("Couldn&#x27;t reach GitHub.");
    expect(buttons(unreachable)).toEqual(["Try again"]);
  });

  it("before the push: how much waits and for whom, and that a pull request opens with the OK", () => {
    const html = render(createElement(CodeCard, { branches: [notPushed], live: live([approval]), me: "u1", now, linksOf }));
    expect(words(html)).toBe("Code web Waiting for you 3 commits, not pushed yet. A pull request opens when you OK the push.");
    // The branch is in the card's tooltip.
    expect(html).toContain('title="acme/web, otterflo/ENG-12-csv-export"');
    const other = render(createElement(CodeCard, { branches: [notPushed], live: live([approval]), me: "u2", now }));
    expect(words(other)).toContain("Waiting for Alex 3 commits, not pushed yet. A pull request opens when Alex OKs the push.");
    // Amber is for the one it waits for.
    expect(html).toContain('data-tone="amber"');
    expect(other).not.toContain('data-tone="amber"');
  });

  it("pushed, with a failed check: the pull request, which check failed, and each of them behind it", () => {
    const html = render(createElement(CodeCard, { branches: [pushed], live: null, now, linksOf }));
    expect(words(html)).toMatch(/^Code Add CSV export to orders web Open Failed 1 of 4 checks failed: tests \d/);
    expect(html).toMatch(/<a href="\/code"[^>]*title="acme\/web, #482, otterflo\/ENG-12-csv-export"/);
    const { checks } = taskBranchFacts(pushed);
    const open = renderToStaticMarkup(createElement(BranchChecks, { checks, now, startOpen: true }));
    for (const name of ["tests", "lint", "build", "types"]) expect(open).toContain(`data-check="${name}"`);
    expect(open).toMatch(/<a href="https:\/\/github\.com\/acme\/web\/runs\/1"[^>]*aria-label="Open tests on GitHub"/);
    // Nothing can be asked about one of them here.
    expect(open).not.toContain("Ask about this");
  });

  it("says nothing about checks nobody could read, and names the repository of a change without a pull request", () => {
    const { checks: _none, ...unread } = pushed;
    expect(words(render(createElement(CodeCard, { branches: [unread], live: null, now })))).toBe("Code Add CSV export to orders web Open");
    const noPull = words(render(createElement(CodeCard, { branches: [{ ...unread, pullRequest: null }], live: null, working: "Otterflo", now })));
    expect(noPull).toBe(`Code web Pushed ${atTime(pushed.pushedAt, now)} It opens a pull request when Otterflo is done.`);
  });
});

describe("after the push", () => {
  it("says what was pushed and who said yes, linking to the change", () => {
    const html = renderToStaticMarkup(createElement(PushedRow, { branch: pushed, by: "Alex", now, link: linksOf().change }));
    expect(words(html)).toContain("Pushed 3 commits, opened #482 · Alex said yes");
    expect(html).toContain('href="/code"');
    expect(html).toContain(pageTime(pushed.pushedAt, now));
  });

  it("shows the failed check, what it said, who gets it, and Fix the failing check for a person to press", () => {
    const html = render(createElement(CheckFailedCard, { branch: pushed, check: failedChecks[0]!, run, workspaceId: "ws_1", taskId: "ENG-12", now }));
    expect(html).toContain("A check failed on #482");
    expect(html).toContain(`tests · ${pageTime(failedChecks[0]!.completedAt, now)}`);
    expect(html).toContain("orders.test.ts › totals for 3 items");
    expect(words(html)).toContain("Claude Code goes on with ENG-12, on the same branch");
    expect(buttons(html)[0]).toContain("Fix the failing check");
    expect(html).toContain("See the log");
  });
});
