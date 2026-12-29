import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { DraftsProvider, PullScope, type Drafts, type DraftState } from "@/features/github/pull/context";
import {
  ALEX,
  createFakePullApi,
  DANA,
  fakeState,
  MERGE_STATES,
  NOW,
  PAGE_FAILING,
  PAGE_READY,
  PULL_FILES,
  SAM,
  THREAD_LINE_39,
  THREAD_RESOLVED,
  THREADS_FAILING,
  TIMELINE_READY,
  VIEWER_CONNECTED,
  VIEWER_THROUGH_APP,
  WHERE,
} from "@/features/github/pull/fixtures";
import type { PullFiles, PullPage } from "@/features/github/pull/types";
import type { ChangeDocumentProps, ChangeOpen } from "../change-document";

vi.mock("@/lib/api", () => ({ api: {} }));
vi.mock("@/features/github/accounts", () => ({ ConnectGithubBar: () => null, useConnectGithub: () => ({ start: () => undefined, pending: false }) }));
const { pullKeys } = await import("@/features/github/pull/api");
const { useChangeActs } = await import("../change-acts");
const { ChangeDocument, NOTHING_OPEN } = await import("../change-document");
const { changeView } = await import("../change-view");
const { ChangeAbout } = await import("../change-about");
const { Candidates, ReviewPanel } = await import("../change-people");
const { DraftComment, Thread } = await import("../threads");

const api = createFakePullApi(fakeState(PAGE_READY));
const nothing = () => undefined;

const drafts = (list: DraftState[] = []): Drafts => ({ list, count: list.length, start: () => "", change: nothing, discard: async () => undefined, flush: async () => undefined, submitted: nothing });
const DRAFT: DraftState = { id: "d1", anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT", line: 42 }, commitId: PAGE_FAILING.headSha, body: "Helper?", saved: true };

function render(element: ReactElement, page: PullPage = PAGE_READY, mine: Drafts = drafts()): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  client.setQueryData(pullKeys.timeline(WHERE.workspaceId, WHERE.mountId, WHERE.number), { pages: [{ items: TIMELINE_READY, nextCursor: null }], pageParams: [null] });
  const scope: ReactNode = createElement(PullScope, { value: { api, where: WHERE, page, now: NOW }, children: createElement(DraftsProvider, { drafts: mine, children: element }) });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, scope)).replaceAll("<!-- -->", "");
}

const ENTITIES: Record<string, string> = { "#x27": "'", quot: '"', amp: "&", gt: ">", lt: "<" };
/** What somebody reads: tags gone, entities read, spaces folded. */
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x27|quot|amp|gt|lt);/g, (_, name: string) => ENTITIES[name]!)
    .replace(/\s+/g, " ")
    .trim();
/** Each button, by its words or its name, and whether it can be pressed. */
const buttons = (html: string) =>
  [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attributes, inner]) => ({ text: words(inner!) || (/aria-label="([^"]*)"/.exec(attributes!)?.[1] ?? ""), off: /\sdisabled=""/.test(attributes!) }));

interface Made {
  open?: Partial<ChangeOpen>;
  more?: Partial<ChangeDocumentProps>;
}

function Doc({ page, open, more }: Made & { page: PullPage }) {
  const acts = useChangeActs();
  return createElement(ChangeDocument, {
    view: changeView(page, { working: null }),
    acts,
    repo: "api",
    detailed: false,
    open: { ...NOTHING_OPEN, ...open },
    onOpen: nothing,
    atWork: null,
    files: { data: PULL_FILES, error: null, retry: nothing },
    threads: THREADS_FAILING,
    returnTo: "/code",
    ...more,
  });
}
const change = (page: PullPage, made: Made = {}, mine?: Drafts) => render(createElement(Doc, { page, ...made }), page, mine);
const state = (id: string) => MERGE_STATES.find((one) => one.id === id)!.page;

describe("a change's page", () => {
  it("says what it is, whose, when, and has its one button; the number and the branch are more detail", () => {
    const simple = change(PAGE_READY);
    expect(words(simple)).toMatch(/^Return Retry-After on rate-limited responses Merge api · Otterflo, for you · /);
    expect(simple).not.toContain("#318");
    expect(simple).not.toContain("Copy the branch name");
    const detailed = change(PAGE_READY, { more: { detailed: true } });
    expect(words(detailed)).toContain("#318");
    expect(detailed).toContain('aria-label="Copy the branch name otterflo/ACME-142-retry-after"');
  });

  it("says what it is for, then what changed, then a line for the checks, the people, the talk and its task", () => {
    const text = words(change(PAGE_READY, { more: { taskLink: createElement("a") } }));
    const order = ["Rate-limited calls now tell clients", "What changed", "rate-limit.ts", "checks passed", "Sam Taylor commented", "Dana Brooks approved", "comments ", "From ACME-142 Rate-limited calls should say when to retry"].map((part) => text.lastIndexOf(part));
    expect(order.every((place) => place >= 0), JSON.stringify([order, text])).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("leads a file with what changed in it in plain words, where there are any, and else with its name", () => {
    const rows = (files: PullFiles) => [...change(PAGE_READY, { more: { files: { data: files, error: null, retry: nothing } } }).matchAll(/<div data-slot="open-row"[\s\S]*?data-slot="row-side"/g)].map(([row]) => words(row));
    expect(rows(PULL_FILES)[0]).toMatch(/^rate-limit\.ts src\/middleware/);
    const some = rows({ ...PULL_FILES, words: { "src/middleware/rate-limit.ts": "Tells callers when to try again" } });
    expect(some[0]).toMatch(/^Tells callers when to try again rate-limit\.ts/);
    expect(some.slice(1)).toEqual(rows(PULL_FILES).slice(1));
    expect(rows({ ...PULL_FILES, words: null })).toEqual(rows(PULL_FILES));
  });

  it("offers the fix where a check failed, and nothing when nobody could be asked", () => {
    const failed = change(PAGE_FAILING, { more: { startChecks: true } });
    expect(buttons(failed).filter(({ text }) => text === "Fix with Otterflo").length).toBeGreaterThan(0);
    expect(words(failed)).toMatch(/lint Required.*Failed/);
    const can = { ...PAGE_FAILING.viewer.can, fix: { allowed: false, actsAs: null, reason: "No conversation is linked." } };
    const alone = change({ ...PAGE_FAILING, conversation: null, viewer: { ...PAGE_FAILING.viewer, can } }, { more: { startChecks: true } });
    expect(alone).not.toContain("Fix with Otterflo");
    expect(alone).not.toContain("ACME-142 ");
  });

  it("is only something to read once it is merged: by whom, and no button", () => {
    const merged = change(state("merged"));
    expect(words(merged)).toMatch(/Merged by Dana Brooks/);
    for (const word of ["Merge", "Review", "Update branch"]) expect(buttons(merged).map(({ text }) => text)).not.toContain(word);
  });

  it("says why the files can't be read, and leads to them on GitHub", () => {
    const failed = change(PAGE_READY, { more: { files: { error: "GitHub didn't answer.", retry: nothing } } });
    expect(words(failed)).toContain("GitHub didn't answer.");
    expect(failed).toContain(`href="${PAGE_READY.url}/files"`);
    expect(buttons(failed).map(({ text }) => text)).toContain("Try again");
  });

  it("opens the talk: open conversations first, what happened, and a field to write in", () => {
    const text = words(change(PAGE_READY, { open: { comments: "open" } }));
    expect(text).toContain("Should this round up? 0.4s would become 0.");
    expect(text).toContain("Otterflo for Alex pushed 2 commits");
    expect(text).toContain("Rounding looks right now. Thanks!");
    expect(text).toMatch(/Dana Brooks approved/);
    expect(change(PAGE_READY, { open: { comments: "open" } })).toContain('placeholder="Write a comment"');
  });
});

describe("a review", () => {
  const choices = (html: string) =>
    [...html.matchAll(/<label data-choice="([^"]+)"[^>]*>([\s\S]*?)<\/label>/g)].map(([, choice, inner]) => ({
      choice,
      text: words(inner!),
      picked: /role="radio"[^>]*aria-checked="true"/.test(inner!),
      off: /role="radio"[^>]*aria-disabled="true"/.test(inner!),
    }));

  it("starts as words without a decision, takes the comments on lines with it, and can be sent with them alone", () => {
    const html = render(createElement(ReviewPanel, {}), PAGE_FAILING, drafts([DRAFT]));
    expect(choices(html).filter(({ picked }) => picked).map(({ choice }) => choice)).toEqual(["comment"]);
    expect(words(html)).toContain("Your 1 comment on a line goes with it");
    expect(buttons(html).find(({ text }) => text === "Send review")!.off).toBe(false);
  });

  it("has nothing to send without words and comments", () => {
    expect(buttons(render(createElement(ReviewPanel, {}), PAGE_FAILING)).find(({ text }) => text === "Send review")!.off).toBe(true);
  });

  it("can't decide for somebody who isn't on GitHub, and says why", () => {
    expect(choices(render(createElement(ReviewPanel, {}), { ...PAGE_FAILING, viewer: VIEWER_THROUGH_APP }))).toEqual([
      { choice: "comment", text: "Comment Say something, without a decision", picked: true, off: false },
      { choice: "approve", text: "Approve Connect GitHub to approve as yourself", picked: false, off: true },
      { choice: "request_changes", text: "Ask for changes Connect GitHub to request changes as yourself", picked: false, off: true },
    ]);
  });

  it("nobody approves their own", () => {
    const html = render(createElement(ReviewPanel, {}), { ...PAGE_FAILING, viewer: { ...VIEWER_CONNECTED, isAuthor: true } });
    expect(choices(html).find(({ choice }) => choice === "approve")).toMatchObject({ text: "Approve You can't approve your own pull request.", off: true });
  });

  it("asks whoever GitHub allows, and nobody twice", () => {
    const list = (more: Partial<Parameters<typeof Candidates>[0]>) =>
      renderToStaticMarkup(createElement(Candidates, { loading: false, error: null, people: [SAM, DANA], asked: new Set(["samtaylor"]), searched: false, busy: false, onPick: nothing, ...more }));
    expect(buttons(list({}))).toEqual([
      { text: "ST Sam Taylor Asked", off: true },
      { text: "DB Dana Brooks danabrooks", off: false },
    ]);
    expect(words(list({ people: [], searched: true }))).toBe("Nobody by that name can review here.");
  });
});

describe("what is written on lines", () => {
  it("a conversation shows who wrote what, a field to answer in and Resolve", () => {
    const html = render(createElement(Thread, { thread: THREAD_LINE_39 }), PAGE_FAILING);
    expect(words(html)).toMatch(/Sam Taylor.*Should this round up\? 0\.4s would become 0\..*Otterflo for Alex.*Good catch\./);
    expect(html).toContain('placeholder="Answer"');
    expect(buttons(html).map(({ text }) => text)).toContain("Resolve");
  });

  it("a resolved one is a line that opens, and can be opened again", () => {
    const folded = render(createElement(Thread, { thread: THREAD_RESOLVED }), PAGE_FAILING);
    expect(words(folded)).toBe("Resolved by Dana Brooks Could this cover exactly one second too? 2 comments");
    expect(folded).toContain('aria-expanded="false"');
    const open = render(createElement(Thread, { thread: THREAD_RESOLVED, startOpen: true }), PAGE_FAILING);
    expect(words(open)).toContain("Added 1000ms to the cases.");
    expect(buttons(open).map(({ text }) => text)).toContain("Open it again");
  });

  it("a comment through the app is by the person it is for", () => {
    const thread = { ...THREAD_LINE_39, comments: [{ ...THREAD_LINE_39.comments[0]!, author: { ...SAM, kind: "via_otterflo" as const } }] };
    expect(words(render(createElement(Thread, { thread }), PAGE_FAILING))).toContain("Sam Taylor via Otterflo");
  });

  it("one that isn't sent yet says which lines it is on and who it will be by", () => {
    const empty = render(createElement(DraftComment, { draft: { ...DRAFT, body: "" }, autoFocus: false }), PAGE_FAILING);
    expect(empty).toContain('placeholder="Add a comment on line 42"');
    expect(words(empty)).toContain("Shows as you on GitHub");
    expect(buttons(empty).find(({ text }) => text === "Comment")!.off).toBe(true);
    const lines = { ...DRAFT, anchor: { ...DRAFT.anchor, startLine: 40 } };
    const app = render(createElement(DraftComment, { draft: lines, autoFocus: false }), { ...PAGE_FAILING, viewer: VIEWER_THROUGH_APP });
    expect(app).toContain('placeholder="Add a comment on lines 40 to 42"');
    expect(words(app)).toContain("Shows as Alex Morgan via Otterflo");
    expect(buttons(app).find(({ text }) => text === "Comment")!.off).toBe(false);
  });
});

describe("the description", () => {
  const rewrite = { body: "A 429 now carries Retry-After.", model: { provider: "anthropic", id: "fast" }, usage: { inputTokens: 1, outputTokens: 1, costCents: 0 } };

  it("shows a rewrite before anything changes: use it, try again, or not", () => {
    const html = render(createElement(ChangeAbout, { mode: { kind: "rewritten", rewrite }, onMode: nothing }));
    expect(words(html)).toContain("A 429 now carries Retry-After.");
    expect(words(html)).not.toContain("Rate-limited calls now tell clients");
    expect(buttons(html).map(({ text }) => text)).toEqual(["Try again", "Cancel", "Use it"]);
  });

  it("whole, it says who wrote it, and has Edit and Rewrite only for who may", () => {
    const whole = (page: PullPage) => render(createElement(ChangeAbout, { mode: { kind: "whole" }, onMode: nothing }), page);
    expect(words(whole(PAGE_READY))).toContain("Otterflo wrote this from what it changed");
    expect(buttons(whole(PAGE_READY)).map(({ text }) => text)).toEqual(["Edit", "Rewrite with AI", "Show less"]);
    const not = { allowed: false, actsAs: "none" as const, reason: null };
    const can = { ...PAGE_READY.viewer.can, edit: not, rewrite: not };
    expect(buttons(whole({ ...PAGE_READY, viewer: { ...PAGE_READY.viewer, can } })).map(({ text }) => text)).toEqual(["Show less"]);
  });

  it("is nothing on the page of a change without one", () => {
    expect(render(createElement(ChangeAbout, { mode: { kind: "start" }, onMode: nothing }), { ...PAGE_READY, body: "", author: ALEX })).toBe("");
  });
});
