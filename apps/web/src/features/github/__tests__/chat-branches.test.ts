import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { applyBranchUpdated, createGithubApi, githubKeys, githubLoadState, withWatch } from "../api";
import { ChatBranches, ChatBranchStrip } from "../chat-branches";
import { aheadLine, openedText, stripChecks, watchFinished, watchGaveUp, watchStopText } from "../format";
import type { ChatBranch, Watch } from "../types";
import type { ChangeRef } from "@/features/code/place";
import type { OpenItem } from "@/shell/open-item";

const page = vi.hoisted(() => ({ change: null as ChangeRef | null }));
vi.mock("@/shell/use-open-item", () => ({
  useOpenItem: () => ({ href: (item: OpenItem) => (item.kind === "pull" ? `/pulls/${item.number}` : item.kind === "change" ? "/changes/its-own" : "/?"), open: () => undefined }),
}));
vi.mock("@/features/code/place", () => ({ useCodePlace: () => ({ list: null, mountId: page.change?.mountId ?? null, change: page.change }) }));

const watching: Watch = { on: true, stoppedReason: null, wakes: 0 };
/** A member of workspace ws_1, as the app frame gives it. */
const member = { me: { user: { id: "u2", name: "Sam Taylor" } }, workspace: { id: "ws_1", name: "Acme", role: "member" } } as unknown as ActiveWorkspace;
const pushedNoPull: ChatBranch = {
  mountId: "m1",
  repo: "acme/web",
  path: "/Development/web",
  branch: "otterflo/chat-3f9a12bc-csv-export",
  baseBranch: "main",
  ahead: 3,
  behind: 0,
  pushedSha: "d".repeat(40),
  pushedAt: "2026-12-03T11:56:00Z",
  pullRequest: null,
  watch: { on: false, stoppedReason: null, wakes: 0 },
};
const withPull: ChatBranch = {
  ...pushedNoPull,
  pullRequest: { number: 482, url: "https://github.com/acme/web/pull/482", title: "Add CSV export to orders", state: "open", draft: false, checks: "failing" },
  watch: watching,
};

function render(element: ReactElement, seed?: (client: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  seed?.(client);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

/** The text of rendered markup: tags dropped until none is left (one pass can leave a tag behind). */
function textOf(markup: string): string {
  let text = markup;
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(/<[^<>]*>/g, "");
  }
  return text.replace(/[<>]/g, "").trim();
}

function buttons(html: string): string[] {
  return [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(([, inner]) => textOf(inner!));
}

function switches(html: string): string[] {
  return [...html.matchAll(/<(?:button|span)[^>]*role="switch"[^>]*>/g)].map(([tag]) => tag);
}

describe("disconnecting GitHub", () => {
  it("leaves the repos in Files, or takes them out with it", async () => {
    const request = vi.fn(async () => ({}) as never);
    const github = createGithubApi(request);
    await github.disconnect("ws");
    await github.disconnect("ws", { takeOut: true });
    expect(request.mock.calls).toEqual([
      ["DELETE", "/v1/workspaces/ws/plugins/github"],
      ["DELETE", "/v1/workspaces/ws/plugins/github?repos=remove"],
    ]);
  });
});

describe("repo work routes (contracts/github.md, \"REST for repo work\")", () => {
  it("reads a chat's branches, opens its pull request and turns watching on and off", async () => {
    const request = vi.fn(async () => ({}) as never);
    const github = createGithubApi(request);
    await github.chatBranches("c 1");
    await github.openChatPullRequest("c1", { mountId: "m1" });
    await github.watchChatBranch("c1", "m1", false);
    await github.watchTaskBranch("ENG-12", "m1", true);
    expect(request.mock.calls).toEqual([
      ["GET", "/v1/chats/c%201/branches"],
      ["POST", "/v1/chats/c1/pull-requests", { mountId: "m1" }],
      ["PUT", "/v1/chats/c1/branches/m1/watch", { on: false }],
      ["PUT", "/v1/tasks/ENG-12/branches/m1/watch", { on: true }],
    ]);
  });

  it("reads github.branch.updated again for the chat or the task it names", () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    applyBranchUpdated(client, { workspaceId: "ws_1", chatId: "c1" });
    applyBranchUpdated(client, { workspaceId: "ws_1", taskId: "ENG-12" });
    applyBranchUpdated(client, { workspaceId: "ws_1" });
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([githubKeys.chatBranches("c1"), githubKeys.taskBranches("ws_1", "ENG-12")]);
  });

  it("swaps one branch's watch", () => {
    const rows = withWatch([pushedNoPull, { ...pushedNoPull, mountId: "m2" }], "m2", watching);
    expect(rows?.map((row) => row.watch.on)).toEqual([false, true]);
  });
});

describe("the strip's words", () => {
  it("says how far ahead of its base the branch is", () => {
    expect(aheadLine(pushedNoPull)).toBe("3 commits ahead of main");
    expect(aheadLine({ ...pushedNoPull, ahead: 1, behind: 2 })).toBe("1 commit ahead of main, 2 behind");
    expect(aheadLine({ ...pushedNoPull, ahead: 0 })).toBe("Even with main");
    expect(aheadLine({ ...pushedNoPull, ahead: null })).toBe("On GitHub");
    expect(aheadLine({ ...pushedNoPull, ahead: null, pushedAt: null })).toBe("Not pushed yet");
  });

  it("says why watching stopped", () => {
    expect(watchStopText(watching)).toBeNull();
    expect(watchStopText({ on: false, stoppedReason: "merged" })).toBe("Stopped when it merged");
    expect(watchStopText({ on: false, stoppedReason: "closed" })).toBe("Stopped when it closed");
    expect(watchStopText({ on: false, stoppedReason: "no_progress" })).toBe("Stopped after 10 tries without new commits");
    expect(watchStopText({ on: false, stoppedReason: "turned_off" })).toBe("Turned off");
    expect(watchStopText({ on: false, stoppedReason: "no_access" })).toBe("Stopped: no access to the repo's folder");
    expect(watchFinished({ stoppedReason: "merged" })).toBe(true);
    expect(watchFinished({ stoppedReason: "no_progress" })).toBe(false);
  });

  it("says that a watch gave up only while there is something left to do", () => {
    expect(watchGaveUp("open", { on: false, stoppedReason: "no_progress", wakes: 10 })).toBe("Not watching · Stopped after 10 tries without new commits");
    expect(watchGaveUp("open", { on: false, stoppedReason: "no_access", wakes: 2 })).toBe("Not watching · Stopped: no access to the repo's folder");
    expect(watchGaveUp("open", { on: false, stoppedReason: "turned_off", wakes: 0 })).toBeNull();
    expect(watchGaveUp("open", watching)).toBeNull();
    expect(watchGaveUp("closed", { on: false, stoppedReason: "no_progress", wakes: 10 })).toBeNull();
    expect(watchGaveUp(undefined, null)).toBeNull();
  });

  it("says what Open pull request answered", () => {
    expect(openedText({ number: 482 })).toBe("Opened #482");
    expect(openedText({ number: 482, alreadyOpen: true })).toBe("#482 is already open");
  });
});

describe("the chat's branch strip (\"Chats\")", () => {
  it("offers Open pull request to the chat's person once the branch is pushed", () => {
    const html = render(createElement(ChatBranches, { branches: [pushedNoPull], canAct: true }));
    expect(html).toContain("web");
    expect(html).toContain("otterflo/chat-3f9a12bc-csv-export");
    expect(html).toContain("3 commits ahead of main");
    expect(buttons(html)).toEqual(["Open pull request"]);
    expect(switches(html)).toHaveLength(0);
  });

  it("shows no buttons to someone who only reads the chat, or before the push", () => {
    expect(buttons(render(createElement(ChatBranches, { branches: [pushedNoPull], canAct: false })))).toEqual([]);
    const unpushed = render(createElement(ChatBranches, { branches: [{ ...pushedNoPull, pushedAt: null, pushedSha: null, ahead: null }], canAct: true }));
    expect(buttons(unpushed)).toEqual([]);
    expect(unpushed).toContain("Not pushed yet");
  });

  it("marks the branch whose pull request is opening", () => {
    const html = render(createElement(ChatBranches, { branches: [pushedNoPull], canAct: true, opening: "m1" }));
    expect(html).toContain('aria-busy="true"');
  });

  it("once opened: the pull request, its state and checks, and a watch switch", () => {
    const html = render(createElement(ChatBranches, { branches: [withPull], canAct: true }));
    expect(html).toContain("#482 Add CSV export to orders");
    expect(html).toContain('href="https://github.com/acme/web/pull/482"');
    expect(html).toContain("Open");
    expect(html).toContain("Checks failed");
    expect(html).toContain("Watching");
    expect(switches(html)).toHaveLength(1);
    expect(switches(html)[0]).toContain('aria-checked="true"');
    expect(buttons(html)).not.toContain("Open pull request");
  });

  it("shows a draft as Draft and running checks as running", () => {
    const html = render(createElement(ChatBranches, { branches: [{ ...withPull, pullRequest: { ...withPull.pullRequest!, draft: true, checks: "pending" } }], canAct: true }));
    expect(html).toContain("Draft");
    expect(html).toContain("Checks running");
  });

  it("reads the watch without a switch for everyone else", () => {
    const html = render(createElement(ChatBranches, { branches: [withPull], canAct: false }));
    expect(switches(html)).toHaveLength(0);
    expect(html).toContain("Watching");
  });

  it("says why watching stopped, and keeps the switch off once it merged", () => {
    const stuck = render(createElement(ChatBranches, { branches: [{ ...withPull, watch: { on: false, stoppedReason: "no_progress", wakes: 10 } }], canAct: true }));
    expect(stuck).toContain("Not watching");
    expect(stuck).toContain("Stopped after 10 tries without new commits");
    expect(switches(stuck)[0]).not.toContain("data-disabled");

    const merged = render(
      createElement(ChatBranches, {
        branches: [{ ...withPull, pullRequest: { ...withPull.pullRequest!, state: "merged", checks: "passing" }, watch: { on: false, stoppedReason: "merged", wakes: 1 } }],
        canAct: true,
      }),
    );
    expect(merged).toContain("Merged");
    expect(merged).toContain("Stopped when it merged");
    expect(switches(merged)[0]).toContain("data-disabled");
  });

  it("shows nothing while it loads, or without branches", () => {
    expect(render(createElement(ChatBranchStrip, { chatId: "c1", canAct: true }))).toBe("");
    expect(render(createElement(ChatBranchStrip, { chatId: "c1", canAct: true }), (client) => client.setQueryData(githubKeys.chatBranches("c1"), []))).toBe("");
  });

  it("says when GitHub isn't set up on this server, or couldn't be reached, instead of nothing", () => {
    const failing = (error: Error, seed?: (client: QueryClient) => void) =>
      render(createElement(ActiveWorkspaceContext, { value: member }, createElement(ChatBranchStrip, { chatId: "c1", canAct: true })), (client) => {
        const query = client.getQueryCache().build(client, { queryKey: githubKeys.chatBranches("c1") });
        query.setState({ status: "error", error, fetchStatus: "idle" });
        seed?.(client);
      });
    // A server without the route.
    const notBuilt = failing(new ApiError("api", 404, "not_found", "Not found"));
    expect(notBuilt).toContain("GitHub isn&#x27;t set up on this server.");
    // A member gets no link to Plugins › GitHub: owners and admins set it up.
    expect(notBuilt).not.toContain("Plugins › GitHub");
    expect(buttons(notBuilt)).toEqual([]);
    const unavailable = new ApiError("api", 503, "unavailable", "GitHub isn't set up on this server.");
    expect(failing(unavailable, (client) => client.setQueryData(githubKeys.status("ws_1"), { configured: false }))).toContain("GitHub isn&#x27;t set up on this server.");
    // GitHub's status hasn't said yet: nothing, rather than the wrong line.
    expect(failing(unavailable)).toBe("");
    const unreachable = failing(unavailable, (client) => client.setQueryData(githubKeys.status("ws_1"), { configured: true }));
    expect(unreachable).toContain("Couldn&#x27;t reach GitHub.");
    expect(buttons(unreachable)).toEqual(["Try again"]);
    const failed = failing(new ApiError("api", 500, "internal", "Boom"));
    expect(failed).toContain("The chat&#x27;s branches didn&#x27;t load.");
    expect(buttons(failed)).toEqual(["Try again"]);
  });

  it("reads which failure it is", () => {
    expect(githubLoadState(new ApiError("api", 404, "not_found", "Not found"), true)).toBe("not_set_up");
    expect(githubLoadState(new ApiError("api", 405, "method_not_allowed", "No"), undefined)).toBe("not_set_up");
    expect(githubLoadState(new ApiError("api", 501, "not_implemented", "No"), undefined)).toBe("not_set_up");
    expect(githubLoadState(new ApiError("api", 503, "unavailable", "Down"), false)).toBe("not_set_up");
    expect(githubLoadState(new ApiError("api", 503, "unavailable", "Down"), true)).toBe("unreachable");
    expect(githubLoadState(new ApiError("api", 503, "unavailable", "Down"), undefined)).toBe("unreachable");
    expect(githubLoadState(new Error("boom"), true)).toBe("failed");
  });

  it("opens the pull request here by its name, and on GitHub by a link of its own", () => {
    const html = render(createElement(ChatBranches, { branches: [withPull], canAct: false, hrefOf: (branch) => `/pulls/${branch.pullRequest?.number}` }));
    expect(html).toMatch(/<a href="\/pulls\/482"[^>]*>#482 Add CSV export to orders<\/a>/);
    expect(html).toMatch(/<a href="https:\/\/github\.com\/acme\/web\/pull\/482"[^>]*aria-label="Open #482 on GitHub"/);
  });

  it("opens the change by the branch's name before there is a pull request, and a merged one by its number", () => {
    const strip = (branch: ChatBranch) => render(createElement(ChatBranchStrip, { chatId: "c1", canAct: true }), (client) => client.setQueryData(githubKeys.chatBranches("c1"), [branch]));
    expect(strip(pushedNoPull)).toMatch(/<a href="\/changes\/its-own"[^>]*>otterflo\/chat-3f9a12bc-csv-export<\/a>/);
    expect(strip({ ...withPull, pullRequest: { ...withPull.pullRequest!, state: "merged" } })).toMatch(/<a href="\/pulls\/482"/);
  });

  it("doesn't repeat the change that is on the page beside the chat", () => {
    const strip = (change: Partial<ChangeRef>, branch: ChatBranch) => {
      page.change = { mountId: "m1", number: null, chatId: null, taskId: null, ...change };
      const html = render(createElement(ChatBranchStrip, { chatId: "c1", canAct: true }), (client) => client.setQueryData(githubKeys.chatBranches("c1"), [branch]));
      page.change = null;
      return html;
    };
    expect(strip({ number: 482 }, withPull)).toBe("");
    expect(strip({ chatId: "c1" }, pushedNoPull)).toBe("");
    expect(strip({ number: 483 }, withPull)).toContain("#482");
    expect(strip({ mountId: "m2", number: 482 }, withPull)).toContain("#482");
    expect(strip({ chatId: "another" }, pushedNoPull)).toContain("csv-export");
  });

  it("renders the strip from the chat's branches", () => {
    const html = render(createElement(ChatBranchStrip, { chatId: "c1", canAct: true }), (client) =>
      client.setQueryData(githubKeys.chatBranches("c1"), [pushedNoPull, { ...withPull, mountId: "m2" }]),
    );
    // The watch switch of the second has an icon and a name of its own.
    expect(buttons(html).filter(Boolean)).toEqual(["Open pull request"]);
    expect(switches(html)).toHaveLength(1);
    expect(html).toContain("#482 Add CSV export to orders");
  });
});

describe("the strip's other states", () => {
  it("says a push waits for the person's OK before it is on GitHub", () => {
    expect(aheadLine({ ...pushedNoPull, pushedAt: null, ahead: null, waitingPush: true })).toBe("Not pushed · waiting for your OK");
  });

  it("reads checks on the pushed head before there is a pull request, and the pull request's after", () => {
    expect(stripChecks({ pullRequest: null, headChecks: "pending" })).toEqual({ state: "running", text: "Checks running" });
    expect(stripChecks({ pullRequest: null, headChecks: "failing" })).toEqual({ state: "failed", text: "Checks failed" });
    expect(stripChecks({ pullRequest: null, headChecks: null })).toBeNull();
    expect(stripChecks({ pullRequest: { ...withPull.pullRequest!, checks: "passing" }, headChecks: "failing" })).toEqual({ state: "passed", text: "Checks passed" });
  });

  it("shows the head's checks in the chat's strip before there is a pull request", () => {
    const markup = renderToStaticMarkup(createElement(ChatBranches, { branches: [{ ...pushedNoPull, headChecks: "pending" }], canAct: true }));
    expect(markup).toContain("Checks running");
  });
});
