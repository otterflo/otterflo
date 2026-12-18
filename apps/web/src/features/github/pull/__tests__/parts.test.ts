import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { githubKeys } from "../../api";
import { PullApiContext } from "../api";
import { DraftsProvider, PullScope, type Drafts } from "../context";
import { DescriptionCard } from "../conversation-tab";
import { DraftBox, ReviewThreadView } from "../files-tab";
import { ReviewChangesPanel } from "../header";
import { MergeBox, MergeSplitButton } from "../merge-box";
import { CandidateList, PullRail } from "../rail";
import { PullFileTab, pullTabLabel } from "../pull-file-tab";
import { mountForPull, PullTitleLink } from "../pull-link";
import { createFakePullApi, DANA, fakeState, MERGE_STATES, NOW, PAGE_G3, PAGE_G4, SAM, THREAD_LINE_39, THREAD_RESOLVED, VIEWER_CONNECTED, VIEWER_THROUGH_APP, WHERE } from "../fixtures";
import type { RepoMount } from "../../types";
import type { PullPage } from "../types";

const api = createFakePullApi(fakeState(PAGE_G4));

function render(element: ReactElement, page: PullPage = PAGE_G4, drafts?: Drafts): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  let inner: ReactNode = createElement(PullScope, { value: { api, where: WHERE, page, now: NOW }, children: element });
  if (drafts) inner = createElement(DraftsProvider, { drafts, children: inner });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(PullApiContext.Provider, { value: api }, inner)));
}

function textOf(html: string): string {
  return html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    // One pass, so an entity's text is never read as another entity.
    .replace(/&(#x27|quot|amp);/g, (_, name: string) => ({ "#x27": "'", quot: '"', amp: "&" })[name] ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Each button: its words, and whether it is disabled. */
function buttons(html: string): Array<{ text: string; disabled: boolean }> {
  return [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attributes, inner]) => ({ text: textOf(inner!), disabled: /\sdisabled=""/.test(attributes!) }));
}

/** Each Review changes choice: its words, and whether it is picked or can't be. */
function choices(html: string): Array<{ choice: string; text: string; checked: boolean; disabled: boolean }> {
  return [...html.matchAll(/<label data-choice="([^"]+)"[^>]*>([\s\S]*?)<\/label>/g)].map(([, choice, inner]) => ({
    choice: choice!,
    text: textOf(inner!),
    checked: /role="radio"[^>]*aria-checked="true"/.test(inner!),
    disabled: /role="radio"[^>]*aria-disabled="true"/.test(inner!),
  }));
}

const stateOf = (id: string) => MERGE_STATES.find((one) => one.id === id)!.page;
const box = (id: string, page = stateOf(id)) => {
  const html = render(createElement(MergeBox), page);
  return { html, text: textOf(html), buttons: buttons(html) };
};

const drafts = (count: number): Drafts => ({
  list: [],
  count,
  start: () => "",
  change: () => undefined,
  discard: async () => undefined,
  flush: async () => undefined,
  submitted: () => undefined,
});

describe("the merge box in every state (G4 and its side frame)", () => {
  it("ready: the lines, Close pull request and the split button", () => {
    const { html, text, buttons: all } = box("ready");
    expect(text).toContain("Ready to merge All checks passed build, test, lint 1 approval Dana Brooks No conflicts with main Up to date");
    expect(all.map((one) => one.text)).toEqual(["Close pull request", "Squash and merge", ""]);
    expect(all[1]!.disabled).toBe(false);
    expect(html).toContain('aria-label="Merge methods"');
    expect(html).not.toContain('role="switch"');
  });

  it("ready with one method: a plain button", () => {
    const { html, buttons: all } = box("ready-one-method");
    expect(all.map((one) => one.text)).toEqual(["Close pull request", "Squash and merge"]);
    expect(html).not.toContain('aria-label="Merge methods"');
  });

  it("checks running: the button waits, and Merge when checks pass shows", () => {
    const { html, text, buttons: all } = box("checks-pending");
    expect(text).toContain("Checks running Waiting for checks");
    expect(all.find((one) => one.text === "Squash and merge")!.disabled).toBe(true);
    expect(html).toContain('role="switch"');
    expect(text).toContain("Merge when checks pass · Squash and merge");
  });

  it("auto-merge on: who set it and Cancel auto-merge, whatever the state", () => {
    const { text, buttons: all } = box("auto-merge-on");
    expect(text).toContain("Merges when checks pass · Squash and merge · set by Alex Morgan");
    expect(all.map((one) => one.text)).toContain("Cancel auto-merge");
    expect(all.map((one) => one.text)).not.toContain("Squash and merge");
  });

  it("a required check failed: Fix with Otterflo", () => {
    const { text, buttons: all } = box("checks-failed");
    expect(text).toContain("A required check failed: lint");
    expect(all.map((one) => one.text)).toContain("Fix with Otterflo");
  });

  it("waiting for an approval, and changes requested by Dana", () => {
    expect(box("review-required").text).toContain("Waiting for an approval");
    expect(box("changes-requested").text).toContain("Changes requested by Dana Brooks");
  });

  it("blocked and draft: the words and Open in GitHub", () => {
    expect(box("blocked").text).toContain("Can't merge yet GitHub blocks merging: one of acme/api's rules isn't met yet. Open in GitHub");
    expect(box("draft").text).toContain("This pull request is a draft. Open in GitHub");
  });

  it("behind: the base's new commits as dots, Update branch, and checks running again", () => {
    const { html, text, buttons: all } = box("behind");
    expect(text).toContain("This branch is 4 commits behind main main Checks run again after the update");
    expect(html.match(/rounded-full bg-warning/g)).toHaveLength(4);
    expect(all.map((one) => one.text)).toEqual(["Update branch"]);
  });

  it("conflicts: the file, Open in GitHub and Ask Otterflo to fix (only with a conversation to ask)", () => {
    const { text, buttons: all } = box("conflicts");
    expect(text).toContain("Conflicts with main in src/middleware/rate-limit.ts Open in GitHub");
    expect(all.map((one) => one.text)).toEqual(["Ask Otterflo to fix"]);
    const page = stateOf("conflicts");
    const noFix = box("conflicts", { ...page, viewer: { ...page.viewer, can: { ...page.viewer.can, fix: { allowed: false, actsAs: null, reason: null } } } });
    expect(noFix.buttons).toEqual([]);
  });

  it("unknown, merged and closed", () => {
    expect(box("unknown").text).toBe("Checking whether it can merge…");
    expect(box("merged").text).toBe("Merged by Dana Brooks · Squash and merge");
    expect(box("merged").buttons).toEqual([]);
    const closed = box("closed");
    expect(closed.text).toContain("Closed");
    expect(closed.buttons.map((one) => one.text)).toEqual(["Reopen"]);
  });

  it("the split button's main action is the chosen method", () => {
    const html = renderToStaticMarkup(
      createElement(MergeSplitButton, { methods: ["squash", "merge", "rebase"], method: "rebase", onMethod: () => undefined, commits: 2, baseBranch: "main", repo: "acme/api", onMerge: () => undefined }),
    );
    expect(buttons(html).map((one) => one.text)).toEqual(["Rebase and merge", ""]);
    const merge = renderToStaticMarkup(createElement(MergeSplitButton, { methods: ["merge"], method: "merge", onMethod: () => undefined, commits: 2, baseBranch: "main", repo: "acme/api", onMerge: () => undefined }));
    expect(buttons(merge).map((one) => one.text)).toEqual(["Merge"]);
  });
});

describe("the Review changes menu (side frame G3)", () => {
  it("draws the summary, the three choices, the draft count and Submit review", () => {
    const html = render(createElement(ReviewChangesPanel, { initial: { choice: "approve", body: "Rounding fix looks right. Ship it once lint is green." } }), PAGE_G3, drafts(1));
    const text = textOf(html);
    expect(text).toContain("Summary Rounding fix looks right. Ship it once lint is green.");
    expect(text).toContain("Comment Feedback without a decision Approve Ready to merge Request changes Needs work before merging");
    expect(text).toContain("Adds 1 draft comment Submit review");
    expect(choices(html).filter((one) => one.checked).map((one) => one.choice)).toEqual(["approve"]);
    expect(buttons(html).find((one) => one.text === "Submit review")!.disabled).toBe(false);
  });

  it("disables Approve and Request changes without an account, with why", () => {
    const html = render(createElement(ReviewChangesPanel), { ...PAGE_G3, viewer: VIEWER_THROUGH_APP });
    expect(choices(html)).toEqual([
      { choice: "comment", text: "Comment Feedback without a decision", checked: true, disabled: false },
      { choice: "approve", text: "Approve Connect GitHub to approve as yourself", checked: false, disabled: true },
      { choice: "request_changes", text: "Request changes Connect GitHub to request changes as yourself", checked: false, disabled: true },
    ]);
    // Comment with no words and no drafts can't go yet.
    expect(buttons(html).find((one) => one.text === "Submit review")!.disabled).toBe(true);
    expect(textOf(html)).not.toContain("draft comment");
  });

  it("says the author can't approve their own pull request", () => {
    const html = render(createElement(ReviewChangesPanel), { ...PAGE_G3, viewer: { ...VIEWER_CONNECTED, isAuthor: true } });
    expect(choices(html).find((one) => one.choice === "approve")).toMatchObject({ text: "Approve You can't approve your own pull request.", disabled: true });
  });
});

describe("threads and drafts (G3)", () => {
  it("draws a thread's comments by who wrote them, with Reply and Resolve", () => {
    const text = textOf(render(createElement(ReviewThreadView, { thread: THREAD_LINE_39 }), PAGE_G3));
    expect(text).toContain("Sam Taylor 12 min ago Should this round up? 0.4s would become 0.");
    expect(text).toContain("Otterflo for Alex · 4 min ago Good catch.");
    expect(text).toContain("Resolve");
  });

  it("folds a resolved thread to one line, and opens it with Unresolve", () => {
    const folded = render(createElement(ReviewThreadView, { thread: THREAD_RESOLVED }), PAGE_G3);
    expect(textOf(folded)).toBe("Resolved by Dana Brooks · Could this cover exactly one second too? 2 comments");
    expect(folded).toContain('aria-expanded="false"');
    const open = textOf(render(createElement(ReviewThreadView, { thread: THREAD_RESOLVED, defaultOpen: true }), PAGE_G3));
    expect(open).toContain("Added 1000ms to the cases.");
    expect(open).toContain("Unresolve");
  });

  it("draws a comment through the app by the person it is for", () => {
    const thread = { ...THREAD_LINE_39, comments: [{ ...THREAD_LINE_39.comments[0]!, author: { ...SAM, kind: "via_otterflo" as const } }] };
    expect(textOf(render(createElement(ReviewThreadView, { thread }), PAGE_G3))).toContain("Sam Taylor via Otterflo · 12 min ago");
  });

  it("says who a draft shows as, for each actor, and its line or lines", () => {
    const draft = { id: "d1", anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT" as const, line: 42 }, commitId: PAGE_G3.headSha, body: "", saved: false };
    const mine = render(createElement(DraftBox, { draft, autoFocus: false }), PAGE_G3);
    expect(mine).toContain('placeholder="Add a comment on line 42"');
    expect(textOf(mine)).toBe("Shows as you on GitHub Cancel Comment");
    expect(buttons(mine).find((one) => one.text === "Comment")!.disabled).toBe(true);
    const app = render(createElement(DraftBox, { draft: { ...draft, anchor: { ...draft.anchor, startLine: 40 }, body: "Helper?" }, autoFocus: false }), { ...PAGE_G3, viewer: VIEWER_THROUGH_APP });
    expect(app).toContain('placeholder="Add a comment on lines 40 to 42"');
    expect(textOf(app)).toContain("Shows as Alex Morgan via Otterflo");
    expect(buttons(app).find((one) => one.text === "Comment")!.disabled).toBe(false);
  });
});

describe("Rewrite with AI (G4)", () => {
  it("shows the rewrite first, with Use it, Try again and Cancel", () => {
    const html = render(
      createElement(DescriptionCard, { initialMode: { kind: "preview", rewrite: { body: "A 429 now carries Retry-After.", model: { provider: "anthropic", id: "fast" }, usage: { inputTokens: 1, outputTokens: 1, costCents: 0 } } } }),
    );
    const text = textOf(html);
    expect(text).toContain("Rewritten with AI. Nothing changes until you use it.");
    expect(text).toContain("A 429 now carries Retry-After.");
    expect(text).not.toContain("Rate-limited calls now tell clients");
    expect(buttons(html).map((one) => one.text)).toEqual(["Try again", "Cancel", "Use it"]);
  });

  it("leaves Edit and Rewrite with AI out for someone who can't edit", () => {
    const can = { ...PAGE_G4.viewer.can, edit: { allowed: false, actsAs: "none" as const, reason: null }, rewrite: { allowed: false, actsAs: null, reason: null } };
    expect(buttons(render(createElement(DescriptionCard), { ...PAGE_G4, viewer: { ...PAGE_G4.viewer, can } }))).toEqual([]);
  });
});

describe("the rail and the reviewer picker", () => {
  it("shows each reviewer's state, Approved included", () => {
    expect(textOf(render(createElement(PullRail), PAGE_G4))).toContain("Reviewers ST Sam Taylor Commented DB Dana Brooks Approved Request review");
  });

  it("lists who may be asked, those asked already grayed out", () => {
    const html = renderToStaticMarkup(createElement(CandidateList, { loading: false, error: null, people: [SAM, DANA], asked: new Set(["samtaylor"]), searched: false, busy: false, onPick: () => undefined }));
    expect(buttons(html)).toEqual([
      { text: "ST Sam Taylor Asked", disabled: true },
      { text: "DB Dana Brooks danabrooks", disabled: false },
    ]);
    expect(textOf(renderToStaticMarkup(createElement(CandidateList, { loading: false, error: null, people: [], asked: new Set<string>(), searched: true, busy: false, onPick: () => undefined })))).toBe(
      "Nobody by that name can review here.",
    );
  });
});

describe("the tab and the ask_to_merge card's link", () => {
  const mount: RepoMount = { id: WHERE.mountId, teamId: "t1", path: "/Development/api", name: "api", repo: "acme/api" };
  const member = { me: { user: { id: "u_alex", name: "Alex Morgan" } }, workspace: { id: "ws_1", slug: "acme", name: "Acme", role: "member" } } as unknown as ActiveWorkspace;

  it("labels the tab acme/api #318, or #318 until the repo is known", () => {
    expect(pullTabLabel("acme/api", 318)).toBe("acme/api #318");
    expect(pullTabLabel(null, 318)).toBe("#318");
    const client = new QueryClient();
    client.setQueryData(githubKeys.mounts("ws_1"), [mount]);
    const tab = (id: string) =>
      renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client },
          createElement(ActiveWorkspaceContext.Provider, { value: member }, createElement(PullFileTab, { id, active: true, onSelect: () => undefined, onClose: () => undefined })),
        ),
      );
    expect(textOf(tab(`pull:${WHERE.mountId}:318`))).toContain("acme/api #318");
    expect(textOf(tab("pull:other:7"))).toContain("#7");
  });

  it("finds the repo's mount by its folder, else by owner/name", () => {
    expect(mountForPull([mount], { path: "/Development/api" })).toBe(mount);
    expect(mountForPull([mount], { repo: "Acme/API" })).toBe(mount);
    expect(mountForPull([mount], { repo: "acme/web" })).toBeNull();
    expect(mountForPull(undefined, { repo: "acme/api" })).toBeNull();
  });

  it("keeps the title as text outside a workspace", () => {
    expect(renderToStaticMarkup(createElement(PullTitleLink, { repo: "acme/api", number: 318, children: "Return Retry-After" }))).toBe("Return Retry-After");
  });
});
