import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/api/types";
import { MessageAnswerActions, RunAnswerActions } from "../answer-actions";
import { logoSources, providerName, runSources, sourcesLabel } from "../answer-sources";
import { messageAnswer, plainText, runAnswer } from "../answer-text";
import { applyRunEvents, emptyRunState, type RunState } from "../run-state";
import { parseRunEvent } from "../run-types";

/*
 * The row under an agent's answer (First Light, "Conversation"): what Copy copies, which message
 * the thumbs rate, and the sources chip's list of what the run used.
 */

const replay = (events: ReadonlyArray<readonly [string, Record<string, unknown>]>): RunState =>
  applyRunEvents(
    emptyRunState("run-1"),
    events.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })!),
  );

const reply = (id: string, content: string, fields: Partial<Message> = {}): Message => ({
  id,
  chatId: "chat-1",
  role: "assistant",
  content,
  attachments: [],
  author: { userId: "u-alex", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" } } as Message["author"],
  runId: "run-1",
  createdAt: "2026-12-13T10:00:00.000Z",
  ...fields,
});

const finished = ["run.finished", { status: "finished", summary: null, changedFiles: [], conflicts: [] }] as const;
const step = (stepId: string, name: string, server: string, extra: Record<string, unknown> = {}) =>
  [
    ["step.started", { stepId, tool: { name, server }, title: name, ...extra }],
    ["step.finished", { stepId, status: "ok", summary: "Done" }],
  ] as const;

describe("a run's answer", () => {
  it("is everything the agent wrote, with its last message to rate, once the run is done", () => {
    const events = [
      ["message.completed", { messageId: "m1", text: "Looking now." }],
      ...step("s1", "read", "sandbox"),
      ["message.completed", { messageId: "m2", text: "The shop is **ready**." }],
    ] as const;
    expect(runAnswer(replay([["run.started", { run: null }], ...events]), [])).toBeNull();
    const done = replay([...events, finished]);
    const m2 = reply("m2", "The shop is **ready**.", { myRating: "up" });
    expect(runAnswer(done, [reply("m1", "Looking now."), m2])).toEqual({ text: "Looking now.\n\nThe shop is **ready**.", chatId: "chat-1", message: m2 });
    // A run sheet has no messages: it copies, and rates nothing.
    expect(runAnswer(done, [])).toEqual({ text: "Looking now.\n\nThe shop is **ready**.", chatId: null, message: null });
  });

  it("has none when it failed, wrote nothing, or its last words are hidden from the reader", () => {
    expect(runAnswer(replay([["message.completed", { messageId: "m1", text: "Hi" }], ["run.failed", { error: "Out of time." }]]), [])).toBeNull();
    expect(runAnswer(replay([...step("s1", "read", "sandbox"), finished]), [])).toBeNull();
    const hidden = replay([
      ["message.completed", { messageId: "m1", text: "Opening Finance." }],
      ["message.completed", { messageId: "m2", hidden: true, sources: ["Finance"] }],
      finished,
    ]);
    expect(runAnswer(hidden, [])).toBeNull();
  });

  it("comes from the saved messages before the run's events load", () => {
    const state = { ...emptyRunState("run-1"), status: "finished" as const };
    const last = reply("m2", "Done.");
    expect(runAnswer(state, [reply("m1", "First."), last])).toEqual({ text: "First.\n\nDone.", chatId: "chat-1", message: last });
    expect(runAnswer(state, [reply("m1", "First."), reply("m2", "", { hidden: true, sources: ["Finance"] })])).toBeNull();
    expect(messageAnswer(reply("m3", " An older answer. "))).toMatchObject({ text: "An older answer." });
    expect(messageAnswer(reply("m3", "", { hidden: true }))).toBeNull();
  });
});

describe("plain text", () => {
  it("keeps the words of Markdown without its marks", () => {
    const markdown = [
      "## Launch",
      "",
      "The shop is **ready** & the email uses `cutoff < 17`. See [the brief](https://acme.example/brief).",
      "",
      "- One",
      "- Two",
      "  - Nested",
      "",
      "3. Third",
      "4. Fourth",
      "",
      "| Item | Stock |",
      "|---|---|",
      "| Mug | 12 |",
      "",
      "```js",
      "const a = 1;",
      "```",
      "",
      "> Quoted <b>bold</b>",
    ].join("\n");
    expect(plainText(markdown)).toBe(
      [
        "Launch",
        "",
        "The shop is ready & the email uses cutoff < 17. See the brief.",
        "",
        "- One\n- Two\n  - Nested",
        "",
        "3. Third\n4. Fourth",
        "",
        "Item\tStock\nMug\t12",
        "",
        "const a = 1;",
        "",
        "Quoted bold",
      ].join("\n"),
    );
  });
});

describe("what a run used", () => {
  const answer = { tool: "query_source", source: { id: "src-1", name: "Larkspur" }, sql: "SELECT id FROM orders", columns: [], rows: [], rowCount: 0, shown: 0, truncated: false };

  it("lists plugins, data sources, web pages, web search and files read, each once, plugins first", () => {
    const state = replay([
      ...step("r1", "read", "sandbox", { paths: ["/Marketing/brand.md"] }),
      ...step("r2", "read_file", "otterflo", { paths: ["/Marketing/brand.md", "/Marketing/table.md"] }),
      ...step("w1", "websearch", "sandbox", { input: { query: "launch videos" } }),
      ...step("w2", "websearch", "sandbox", { input: { query: "teasers" } }),
      ...step("f1", "webfetch", "sandbox", { input: { url: "https://www.youtube.com/watch?v=acme1" } }),
      ...step("f2", "webfetch", "sandbox", { input: { url: "javascript:alert(1)" } }),
      ["step.started", { stepId: "q1", tool: { name: "query_source", server: "otterflo" }, title: "Query Larkspur" }],
      ["step.finished", { stepId: "q1", status: "ok", summary: "Done", answer }],
      ...step("p1", "run_plugin_api", "otterflo", { input: { api: "shopify.products.list", plugin: "@acme" } }),
      ...step("p2", "run_plugin_api", "otterflo", { input: { api: "shopify.orders.list" } }),
      ...step("p3", "mcp__gmail__search_threads", "claude-code"),
      ...step("p4", "get_plugin_result", "otterflo", { input: { requestId: "req-1" } }),
      ...step("o1", "bash", "sandbox"),
      ["run.finished", { status: "finished", summary: null, changedFiles: ["/Marketing/table.md"], conflicts: [] }],
    ]);
    const sources = runSources(state, new Map([["gmail", "Gmail"]]));
    expect(sources.map((source) => [source.kind, source.name])).toEqual([
      ["plugin", "Shopify"],
      ["plugin", "Gmail"],
      ["database", "Larkspur"],
      ["web", "youtube.com/watch?v=acme1"],
      ["search", "Web search"],
      ["file", "brand.md"],
    ]);
    expect(sources[2]).toMatchObject({ sourceId: "src-1" });
    expect(sources[3]).toMatchObject({ url: "https://www.youtube.com/watch?v=acme1" });
    expect(sources[5]).toMatchObject({ path: "/Marketing/brand.md" });
    expect(sourcesLabel(sources.length)).toBe("6 sources");
    expect(sourcesLabel(1)).toBe("1 source");
    // Three logos, one per look: the plugins' own before the rest.
    expect(logoSources(sources).map((source) => source.key)).toEqual(["plugin:shopify", "plugin:gmail", "database:src-1"]);
    expect(logoSources(sources.slice(3)).map((source) => source.kind)).toEqual(["web", "file"]);
  });

  it("leaves out steps that failed, were denied, or are hidden from the reader", () => {
    const state = replay([
      ["step.started", { stepId: "f1", tool: { name: "webfetch", server: "sandbox" }, input: { url: "https://acme.example/a" } }],
      ["step.finished", { stepId: "f1", status: "error", summary: "404" }],
      ["step.started", { stepId: "p1", tool: { name: "run_plugin_api", server: "otterflo" }, input: { api: "gmail.send" } }],
      ["step.finished", { stepId: "p1", status: "denied", summary: "Denied" }],
      ["step.started", { stepId: "h1", hidden: true, plugin: "sam@acme.example" }],
      ["step.finished", { stepId: "h1", status: "ok", hidden: true, plugin: "sam@acme.example" }],
      finished,
    ]);
    expect(runSources(state)).toEqual([]);
  });

  it("names providers as people do", () => {
    expect(providerName("shopify")).toBe("Shopify");
    expect(providerName("google-drive")).toBe("Google Drive");
    expect(providerName("github")).toBe("GitHub");
    expect(providerName("google-ads")).toBe("Google Ads");
    expect(providerName("notion", new Map([["notion", "Notion workspace"]]))).toBe("Notion workspace");
  });
});

describe("the row, as it renders", () => {
  const render = (element: ReactElement) => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, enabled: false } } });
    return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
  };
  const events = [
    ...step("p1", "run_plugin_api", "otterflo", { input: { api: "shopify.products.list" } }),
    ...step("p2", "run_plugin_api", "otterflo", { input: { api: "gmail.drafts.get" } }),
    ["message.completed", { messageId: "m1", text: "The shop is ready." }],
  ] as const;

  it("shows Copy, the reader's thumb pressed, ··· and the sources once the run is done", () => {
    const html = render(createElement(RunAnswerActions, { run: replay([...events, finished]), replies: [reply("m1", "The shop is ready.", { myRating: "down" })], openPath: () => undefined }));
    expect(html).toContain('aria-label="Copy"');
    expect(html).toMatch(/aria-label="Good answer"[^>]*aria-pressed="false"|aria-pressed="false"[^>]*aria-label="Good answer"/);
    expect(html).toMatch(/aria-label="Bad answer"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Bad answer"/);
    expect(html).toContain('aria-label="More"');
    expect(html).toContain("2 sources");
    expect(html).toContain('data-provider="shopify"');
  });

  it("is there for the keyboard and a finger while the pointer is elsewhere, in room it keeps", () => {
    const html = render(createElement(RunAnswerActions, { run: replay([...events, finished]), replies: [], openPath: () => undefined }));
    const row = /<div role="group" aria-label="Answer actions" class="([^"]*)"/.exec(html)![1]!.split(" ");
    // Out of sight, never out of the page: nothing moves, and Tab reaches it.
    expect(row).toEqual(expect.arrayContaining(["min-h-6", "opacity-0", "group-hover/turn:opacity-100", "has-[:focus-visible]:opacity-100", "pointer-coarse:opacity-100"]));
    // Its menu and its sources stay while one of them is open.
    expect(row).toContain("has-[[aria-expanded=true]]:opacity-100");
    expect(row).not.toContain("hidden");
  });

  it("shows nothing while the run works, and no sources chip when it used nothing", () => {
    expect(render(createElement(RunAnswerActions, { run: replay(events), replies: [], openPath: () => undefined }))).toBe("");
    const plain = render(createElement(MessageAnswerActions, { message: reply("m2", "Done.", { runId: null }) }));
    expect(plain).toContain('aria-label="Copy"');
    expect(plain).not.toContain("sources");
  });
});
