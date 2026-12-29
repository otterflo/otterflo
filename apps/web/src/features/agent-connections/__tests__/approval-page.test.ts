import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, ALEX, appAt, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { parseApproval } from "@/features/chats/run-types";
import { approvalKey } from "@/features/inbox/approval-query";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import { ApiError } from "@/lib/http/errors";
import { emptyTree } from "@/lib/tree/tree-state";
import { ApprovalPage } from "../approval-page";

/*
 * A card's page of its own, where an agent's terminal sends its person: the card as the Inbox shows it,
 * and what to do once it is over, or when it isn't theirs.
 */

vi.mock("@tanstack/react-router", async (original) => {
  const router = await original<typeof import("@tanstack/react-router")>();
  // Nothing draws the route here, so the address says it itself.
  return { ...router, useParams: () => ({ approval: router.useRouterState({ select: (state) => state.location.pathname }).split("/").at(-1) }) };
});
vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<typeof import("@/lib/storage/workspace-storage")>()), useTreeState: () => emptyTree }));
vi.stubGlobal("localStorage", memoryStorage());

const NOW = new Date(2026, 10, 27, 8, 51);
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const DAY = 24 * 60;

const card = (more: object = {}) => ({
  id: "a1",
  runId: null,
  tool: "write_file",
  title: "Save plan.md",
  details: "Claude Code wants to save /General/plan.md.",
  input: { path: "/General/plan.md", content: "The plan" },
  requestedFor: { userId: ALEX, name: "Alex Morgan" },
  createdAt: NOW.toISOString(),
  status: "pending",
  expiresAt: later(4),
  agent: { id: "claude-code", name: "Claude Code", device: "Alex’s Mac" },
  ...more,
});
const RUN = { runId: "run-1", agent: null, run: { kind: "chat", chatId: "chat-1", taskId: null, title: "Exports email", agent: { id: "claude-code", name: "Claude Code" } } };
const email = (more: object = {}, plugin: object = {}) =>
  card({ tool: "run_plugin_api", title: "Send this email to 3 people?", input: {}, expiresAt: later(DAY), plugin: { ...EMAIL_CARD, ...plugin }, ...more });

/** The page's words. `null`: the server knows no such card for this person. */
async function page(approval: object | null | Error): Promise<string> {
  const app = await appAt("/w/acme/approvals/a1");
  const { queryClient } = app;
  queryClient.setDefaultOptions({ queries: { retry: false, retryOnMount: false, staleTime: Infinity } });
  for (const of of ["workspaces", "routines"]) queryClient.setQueryDefaults([of, ACME], { initialData: [] });
  if (approval instanceof Error) await queryClient.prefetchQuery({ queryKey: approvalKey("a1"), queryFn: () => Promise.reject(approval) });
  else queryClient.setQueryData(approvalKey("a1"), approval && parseApproval(approval));
  return app
    .drawn(createElement(ApprovalPage))
    .replace(/<[^>]+>/g, "|")
    .replace(/&#x27;/g, "'")
    .replace(/(?:\|\s*)+/g, "|");
}

beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

describe("while it waits", () => {
  it("says who asks, for how long its agent waits, and until when a write to an app account does", async () => {
    expect(await page(card())).toMatch(/\|Claude Code on Alex’s Mac\|.*\|Save \|plan\.md\|\?\|[^]*\|Claude Code waits 4 more minutes, then carries on without it\|/);
    expect(await page(email())).toContain("|Waits until tomorrow, 8:51 AM|");
  });

  it("has the card's own answers, and leads to the Inbox", async () => {
    const file = await page(card());
    for (const answer of ["Allow once", "Always allow", "Deny", "Open in the Inbox"]) expect(file).toContain(`|${answer}|`);
    // What goes out is all there to read, and is sent or not: whoever wants it another way says so to the agent.
    for (const each of [email(), email(RUN), email(RUN, { waiting: true })]) {
      const write = await page(each);
      for (const words of ["Send to 3", "Not now", "Hi Riley, thanks for trying Acme this week. Want 15 minutes on Thursday?"]) expect(write).toContain(`|${words}|`);
      expect(write).not.toMatch(/\|(Always allow|Deny)\|/);
    }
  });

  it("opens the chat it is from, where there is one", async () => {
    expect(await page(card(RUN))).toContain("|Open the chat|");
    expect(await page(card())).not.toContain("|Open the chat|");
  });
});

describe("once it is over", () => {
  const at = { decidedAt: later(-1) };

  it("says what the answer did, and that the person can go back to their terminal", async () => {
    const once = await page(card({ status: "allowed", decision: "allow_once", ...at }));
    expect(once).toContain("|You said yes at 8:50 AM|You can go back to Claude Code.|");
    expect(once).not.toContain("|Allow once|");
    expect(await page(card({ status: "allowed", decision: "always_allow", ...at }))).toContain("|You said yes at 8:50 AM|Claude Code won't ask about this again.|You can go back to Claude Code.|");
    expect(await page(card({ status: "denied", message: "Not that folder.", ...at }))).toContain("|You said no at 8:50 AM|“Not that folder.”|You can go back to Claude Code.|");
    // A run's agent waits in its chat.
    expect(await page(card({ ...RUN, status: "allowed", decision: "allow_once", ...at }))).not.toContain("You can go back");
  });

  it("says so too when nobody answered in time, also before the server does, or when nothing asks anymore", async () => {
    for (const late of [card({ status: "expired" }), card({ expiresAt: later(-1) })]) {
      expect(await page(late)).toContain("|Nobody answered in time|Claude Code carried on without it.|");
      expect(await page(late)).not.toContain("|Allow once|");
    }
    expect(await page(card({ ...RUN, status: "canceled" }))).toContain("|The run ended first|");
  });
});

describe("a card that can't be read", () => {
  it("isn't theirs, or never was: it says which account they are signed in with", async () => {
    const html = await page(null);
    expect(html).toContain("|This approval isn't yours|");
    expect(html).toContain("You're signed in as alex@acme.example");
    expect(html).toContain("|Open your Inbox|");
  });

  it("didn't load: it says why, and tries again", async () => {
    const html = await page(new ApiError("api", 500, "internal", "The database is away"));
    expect(html).toContain("|This approval didn't load|");
    expect(html).toContain("|Try again|");
    expect(html).not.toContain("isn't yours");
  });
});
