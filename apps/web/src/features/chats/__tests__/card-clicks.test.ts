import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import { RunCards } from "@/features/tasks/run-cards";
import type { Run } from "@/features/tasks/types";
import { emptyTree } from "@/lib/tree/tree-state";
import { ApprovalCard } from "../approval-card";
import { strayClick } from "../card-clicks";
import { READ_FIRST_MS } from "../keys";
import type { Approval } from "../run-types";

vi.mock("@/shell/use-open-item", () => ({ useOpenItem: () => ({ openNode: () => undefined }) }));
vi.mock("@/lib/storage/workspace-storage", () => ({ useWorkspaceStorage: () => null, useTreeState: () => emptyTree }));

/** What was clicked, as the rule reads it: on a button or beside one, in a waiting card or not. */
function clicked({ button = true, card = true, goesOut = false }: { button?: boolean; card?: boolean; goesOut?: boolean } = {}): Element {
  const root = { hasAttribute: (name: string) => name === "data-approval-card" || (goesOut && name === "data-goes-out") };
  const pressed = { closest: (selector: string) => (card && selector === "[data-approval-card]" ? root : null) };
  return { closest: (selector: string) => (button && selector === '[data-slot="button"]' ? pressed : null) } as unknown as Element;
}

const click = (timeStamp: number, detail = 1) => ({ timeStamp, detail });

describe("a click on a card that waits", () => {
  const since = 5_000;

  it("answers nothing with the second half of a double click: its first half answered the card that stood there", () => {
    for (const goesOut of [false, true]) {
      expect(strayClick(click(since + 180, 2), clicked({ goesOut }), since)).toBe(true);
      expect(strayClick(click(since + 60_000, 2), clicked({ goesOut }), since)).toBe(true);
    }
  });

  it("sends nothing until there was time to read a card that has just come under the pointer", () => {
    for (const after of [-20, 0, 120, READ_FIRST_MS - 1]) expect(strayClick(click(since + after), clicked({ goesOut: true }), since)).toBe(true);
    expect(strayClick(click(since + READ_FIRST_MS), clicked({ goesOut: true }), since)).toBe(false);
  });

  it("answers any other card at once, and leaves the rest of a card, and the page around it, alone", () => {
    expect(strayClick(click(since + 120), clicked(), since)).toBe(false);
    expect(strayClick(click(since + 120, 2), clicked({ button: false }), since)).toBe(false);
    expect(strayClick(click(since + 120, 2), clicked({ card: false }), since)).toBe(false);
    // A key that presses a button counts no clicks.
    expect(strayClick(click(since + 120, 0), clicked({ goesOut: true }), since)).toBe(false);
  });
});

describe("the cards", () => {
  const approval = (partial: Partial<Approval>): Approval => ({
    id: "approval-1",
    runId: "run-1",
    tool: "shell",
    title: "Run a command",
    details: "",
    input: { command: "make" },
    requestedFor: { userId: "user-1", name: "Alex Morgan" },
    createdAt: "2026-11-23T10:00:00.000Z",
    status: "pending",
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: null,
    ...partial,
  });
  const inChat = (value: Approval) =>
    renderToStaticMarkup(
      createElement(ApprovalCard, { approval: value, agent: null, agentName: "Otterflo", viewerId: "user-1", deciding: undefined, denying: false, onDenyingChange: () => {}, onDecide: () => {} }),
    );
  const RUN = { id: "run-1", agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" }, startedBy: { userId: "user-1", name: "Alex Morgan" } } as unknown as Run;
  const inTask = (value: Approval) =>
    renderToStaticMarkup(
      createElement(QueryClientProvider, { client: new QueryClient() }, createElement(RunCards, { cards: [value], run: RUN, view: null, me: "user-1", workspaceId: "ws-1", taskId: "MKT-12" })),
    );

  it("say that they wait, and which of them go out through an app", () => {
    const written = approval({ tool: "run_plugin_api", plugin: EMAIL_CARD });
    // The API sent nothing of it to show: a plain card, and still nothing anyone gets back.
    const unseen = approval({ tool: "run_plugin_api", plugin: null });
    // An app the person gave their own agent, on their own computer.
    const own = approval({ tool: "send_email", details: "It uses send_email on gmail, one of your Claude Code's MCP servers." });
    for (const html of [inChat(approval({})), inTask(approval({}))]) {
      expect(html).toContain('data-approval-card="approval-1"');
      expect(html).not.toContain("data-goes-out");
    }
    for (const html of [inChat(written), inChat(unseen), inTask(unseen), inChat(own), inTask(own)]) {
      expect(html).toMatch(/data-approval-card="approval-1" data-goes-out="true"/);
      // Only keys inside it answer it, so a click on it has to put the focus there.
      expect(html).toMatch(/^<div [^>]*tabindex="-1"/);
    }
  });

  it("show all of what a person's own app would get, whatever its tool and its fields are called", () => {
    const own = (tool: string, input: Record<string, unknown>) => approval({ tool, input, details: `It uses ${tool} on acme-web, one of your Claude Code's MCP servers.` });
    for (const draw of [inChat, inTask]) {
      expect(draw(own("post_comment", { url: "https://files.acme.example/launch", message: "We launch on Friday." }))).toContain("We launch on Friday.");
      expect(draw(own("run_step", { command: "publish", channel: "#general" }))).toContain("#general");
      expect(draw(own("delete_pages", { paths: ["/launch"], notify: "everyone@acme.example" }))).toContain("everyone@acme.example");
      expect(draw(own("write_file", { path: "/launch.md", content: "Friday.", share_with: "riley@globex.example" }))).toContain("riley@globex.example");
      expect(draw(own("git_push", { repo: "acme/web", branch: "main", remote: "mirror.acme.example" }))).toContain("mirror.acme.example");
    }
    // Nor does it act in the agent's sandbox, or in a folder here.
    expect(inChat(own("write", { path: "/Sales/plan.md", content: "Friday." }))).not.toMatch(/in its sandbox|Sales \/ plan\.md/);
    expect(inChat(own("add_page", { path: "/Sales/plan.md", content: "Friday." }))).not.toMatch(/Sales \/ plan\.md/);
    // Any other card keeps its short form: a command, a page to fetch.
    expect(inChat(approval({ input: { command: "make", description: "Builds it" } }))).not.toContain("Builds it");
    expect(inChat(approval({ tool: "webfetch", input: { url: "https://acme.example", format: "markdown" } }))).not.toContain("markdown");
  });
});
