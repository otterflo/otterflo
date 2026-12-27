import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMAIL_CARD, ME } from "@/features/plugins/__tests__/fixtures";
import { queryKeys } from "@/lib/api/queries";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
  useSearch: () => ({}),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme", role: "owner", logo: null, color: null },
    me: { user: { id: ME.id, name: ME.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));
vi.mock("@/shell/use-open-item", () => ({ useOpenItem: () => ({ open: () => undefined }) }));
vi.mock("@/features/runs/use-review", async (original) => ({
  ...(await original<typeof import("@/features/runs/use-review")>()),
  useToReview: () => ({ ready: false, waits: () => false }),
}));

const { InboxPage } = await import("../inbox-page");

const NOW = new Date(2026, 10, 27, 8, 51);
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const DAY = 24 * 60;

const card = (more: object) => ({
  id: "a1",
  runId: "run-1",
  tool: "write_file",
  title: "Save plan.md",
  details: "Claude Code wants to save /General/plan.md.",
  input: { path: "/General/plan.md", content: "The plan" },
  requestedFor: { userId: ME.id, name: ME.name },
  createdAt: NOW.toISOString(),
  status: "pending",
  expiresAt: later(4),
  run: { kind: "chat", chatId: "chat-1", taskId: null, agent: { id: "claude-code", name: "Claude Code" } },
  ...more,
});
const email = (more: object = {}, plugin: object = {}) =>
  card({ tool: "run_plugin_api", title: "Send this email to 3 people?", input: {}, expiresAt: later(DAY), plugin: { ...EMAIL_CARD, ...plugin }, ...more });

/** The page's words with one card in it, which is open. */
function inbox(approval: object): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(queryKeys.pendingApprovals("ws-1"), [approval]);
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(InboxPage)));
  return html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
}

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

describe("a card in the Inbox", () => {
  it("says how long its agent waits, and until when a write to an app account does", () => {
    expect(inbox(card({}))).toContain("Claude Code waits 4 more minutes, then carries on without it");
    expect(inbox(email())).toContain("|Waits until tomorrow, 8:51 AM|");
    expect(inbox(email({}, { waiting: true }))).toContain("|Waits until tomorrow, 8:51 AM|");
  });

  it("ends a run's write with Not now once its agent carried on: a reason would reach nobody", () => {
    const waiting = inbox(email({}, { waiting: true }));
    expect(waiting).toContain("|Not now|");
    expect(waiting).not.toContain("|Deny|");
    // An agent that still waits hears why, and so does one on the person's own computer, which asks again.
    const local = { runId: null, run: null, agent: { id: "claude-code", name: "Claude Code", device: "Alex’s Mac" } };
    for (const heard of [card({}), email(), email(local, { waiting: true })]) {
      expect(inbox(heard)).toContain("|Deny|");
      expect(inbox(heard)).not.toContain("|Not now|");
    }
  });
});
