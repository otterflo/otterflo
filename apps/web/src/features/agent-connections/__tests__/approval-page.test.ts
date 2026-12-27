import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseApproval } from "@/features/chats/run-types";
import { EMAIL_CARD, ME } from "@/features/plugins/__tests__/fixtures";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ approval: "a1" }),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme", role: "owner", logo: null, color: null },
    me: { user: { id: ME.id, name: ME.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { ApprovalPage } = await import("../approval-page");

const NOW = new Date(2026, 10, 27, 8, 51);
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const DAY = 24 * 60;

const card = (more: object) => ({
  id: "a1",
  runId: null,
  tool: "write_file",
  title: "Save plan.md",
  details: "Claude Code wants to save /General/plan.md.",
  input: { path: "/General/plan.md", content: "The plan" },
  requestedFor: { userId: ME.id, name: ME.name },
  createdAt: NOW.toISOString(),
  status: "pending",
  expiresAt: later(4),
  agent: { id: "claude-code", name: "Claude Code", device: "Alex’s Mac" },
  ...more,
});
const email = (more: object = {}, plugin: object = {}) =>
  card({ tool: "run_plugin_api", title: "Send this email to 3 people?", input: {}, expiresAt: later(DAY), plugin: { ...EMAIL_CARD, ...plugin }, ...more });

/** The page's words. */
function page(approval: object): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["approvals", "a1"], parseApproval(approval));
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ApprovalPage)));
  return html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
}

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

describe("an approval's own page, open", () => {
  it("says how long its agent waits, and until when a write to an app account does", () => {
    expect(page(card({}))).toContain("Claude Code waits 4 more minutes, then carries on without it");
    expect(page(email())).toContain("|Waits until tomorrow, 8:51 AM|");
  });

  it("ends a run's write with Not now once its agent carried on: a reason would reach nobody", () => {
    const run = { runId: "run-1", agent: null, run: { kind: "chat", chatId: "chat-1", taskId: null, agent: { id: "claude-code", name: "Claude Code" } } };
    expect(page(email(run, { waiting: true }))).toContain("|Not now|");
    expect(page(email(run, { waiting: true }))).not.toContain("|Deny|");
    // An agent on the person's own computer asks again for the answer, and hears why.
    for (const heard of [card({}), email(run), email({}, { waiting: true })]) {
      expect(page(heard)).toContain("|Deny|");
      expect(page(heard)).not.toContain("|Not now|");
    }
  });
});
