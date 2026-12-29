import { createElement, type ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, ALEX, appAt, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { chatKeys } from "@/features/chats/api";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import { parseApproval } from "@/features/chats/run-types";
import { queryKeys } from "@/lib/api/queries";
import { emptyTree } from "@/lib/tree/tree-state";
import { CommandPaletteContext } from "@/shell/command-palette-state";
import { answeredItems } from "../answered";
import { approvalKey } from "../approval-query";
import { approvalInboxRows } from "../approval-rows";
import { InboxPage } from "../inbox-page";
import { openItemClock } from "../open-item";
import { InboxSidePanel } from "../side-panel";
import { validateInboxSearch } from "../search";

/*
 * The Inbox at an address: the open item on its page and the list beside it, as they are drawn from what
 * the API answered.
 */

// A page reads what its route made of the address. Nothing draws the route here, so the address says it itself.
vi.mock("@tanstack/react-router", async (original) => {
  const router = await original<typeof import("@tanstack/react-router")>();
  return { ...router, useSearch: () => validateInboxSearch(router.useRouterState({ select: (state) => state.location.search }) as unknown as Record<string, unknown>) };
});
vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<typeof import("@/lib/storage/workspace-storage")>()), useTreeState: () => emptyTree }));
vi.stubGlobal("localStorage", memoryStorage());

const NOW = new Date(2026, 11, 27, 9, 30);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

/** A card as the API sends it. */
const card = (id: string, more: object = {}) => ({
  id,
  runId: `run-${id}`,
  tool: "write_file",
  title: `Save ${id}.md`,
  details: "",
  input: { path: `/General/${id}.md`, content: "The plan" },
  requestedFor: { userId: ALEX, name: "Alex Morgan" },
  createdAt: ago(20),
  status: "pending",
  expiresAt: null,
  run: { kind: "chat", chatId: `chat-${id}`, taskId: null, title: "Exports email", agent: { id: "otterflo", name: "Otterflo" } },
  ...more,
});
const email = card("email", { tool: "run_plugin_api", title: "Send this email to 3 people?", input: {}, plugin: EMAIL_CARD, createdAt: ago(10) });
const answered = (id: string, more: object = {}) => card(id, { status: "allowed", decision: "allow_once", decidedAt: ago(5), ...more });

interface Has {
  waiting?: object[];
  done?: object[];
  /** Cards that are in no list. */
  alone?: object[];
}

/** The app at an address, with every list there: nothing but these cards. */
async function inbox(url: string, { waiting = [], done = [], alone = [] }: Has = {}) {
  const app = await appAt(`/w/acme${url}`);
  const { queryClient } = app;
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  for (const of of ["workspaces", "routines"]) queryClient.setQueryDefaults([of, ACME], { initialData: [] });
  queryClient.setQueryData(queryKeys.pendingApprovals(ACME), waiting);
  for (const most of [8, "all"]) queryClient.setQueryData([...chatKeys.approvals(ACME, "handled"), most], done);
  for (const each of alone) queryClient.setQueryData(approvalKey((each as { id: string }).id), parseApproval(each));
  const palette = { open: () => undefined, close: () => undefined };
  const drawn = (element: ReactElement) => app.drawn(createElement(CommandPaletteContext, { value: palette }, element));
  const words = (html: string) =>
    html
      .replace(/<(style|title)[^>]*>.*?<\/\1>/g, "")
      .replace(/<[^>]+>/g, "|")
      .replace(/&#x27;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/(?:\|\s*)+/g, "|");
  return {
    ...app,
    page: () => words(drawn(createElement(InboxPage))),
    html: () => drawn(createElement(InboxPage)),
    /** What the page is called. */
    open: () => /<div[^>]* data-inbox-page=""[^>]*aria-label="([^"]*)"/.exec(drawn(createElement(InboxPage)))?.[1],
    panel: () => words(drawn(createElement(InboxSidePanel))),
    panelHtml: () => drawn(createElement(InboxSidePanel)),
  };
}

beforeAll(async () => {
  await approvalInboxRows.View.preload!();
});
beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
afterEach(() => {
  vi.useRealTimers();
  openItemClock.show(null, 0);
  for (const key of answeredItems.keys()) answeredItems.back(key);
});

describe("the open item", () => {
  it("is the one the address names, whole, whatever is newer", async () => {
    const at = await inbox("/inbox?item=approval:plan", { waiting: [email, card("plan")] });
    expect(at.open()).toBe("Save plan.md?");
    expect(at.page()).toContain("|Allow once|");
    expect(at.page()).not.toContain("|Send to 3|");
    // The page says what it shows, and only its own card can be answered from it.
    expect(at.html().match(/data-approval-card="[^"]+"/g)).toEqual(['data-approval-card="plan"']);
  });

  it("is the newest one that waits when the address names none", async () => {
    const at = await inbox("/inbox", { waiting: [card("plan"), email] });
    expect(at.page()).toContain("|Send to 3|");
  });

  it("stays when it was answered, and says how it ended in place of its answers", async () => {
    const at = await inbox("/inbox?item=approval:plan", { waiting: [email], done: [answered("plan")] });
    expect(at.open()).toBe("Save plan.md?");
    expect(at.page()).toContain("|You said yes at 9:25 AM|");
    expect(at.page()).not.toContain("|Allow once|");
  });

  it("is found by its id when no list has it anymore", async () => {
    const old = answered("old", { decidedAt: "2026-11-02T09:00:00.000Z" });
    const at = await inbox("/inbox?item=approval:old", { waiting: [email], alone: [old] });
    expect(at.open()).toBe("Save old.md?");
    expect(at.page()).not.toContain("|Send to 3|");
  });

  it("says so when there is none, or it isn't theirs, and never opens another in its place", async () => {
    const at = await inbox("/inbox?item=approval:gone", { waiting: [email] });
    at.queryClient.setQueryData(approvalKey("gone"), null);
    expect(at.page()).toContain("|This page isn’t here anymore|");
    expect(at.page()).toContain("|See what waits|");
    expect(at.page()).not.toContain("|Send to 3|");
    // Another kind's item that no list has.
    const join = await inbox("/inbox?item=join:9", { waiting: [email] });
    expect(join.page()).not.toContain("|Send to 3|");
  });

  it("says when nothing waits, and what to look at instead", async () => {
    expect((await inbox("/inbox")).page()).toContain("|You're all caught up|See what changed today|");
    // One that is over isn't something that waits.
    expect((await inbox("/inbox", { done: [answered("plan")] })).page()).toContain("|You're all caught up|");
    const narrowed = (await inbox("/inbox?from=claude-code", { waiting: [email] })).page();
    expect(narrowed).toContain("|Nothing here for this filter|Show everything|");
    expect(narrowed).not.toContain("caught up");
  });
});

describe("the list beside it", () => {
  it("has what waits, newest first, and the latest few of what is done", async () => {
    const done = Array.from({ length: 6 }, (_, n) => answered(`done${n}`, { decidedAt: ago(30 + n) }));
    const at = await inbox("/inbox?item=approval:plan", { waiting: [card("plan"), email], done });
    const panel = at.panel();
    expect(panel).toContain("|Waiting for you|Send “Your Acme trial: a quick setup call?”?|9:20 AM|Otterflo · Exports email|Save plan.md?|9:10 AM|Otterflo · Exports email|Done|See all|Save done0.md?|9:00 AM|Otterflo · You allowed once|");
    expect(panel).toContain("done3");
    expect(panel).not.toContain("done4");
    // Everything there is, in its place.
    const all = (await inbox("/inbox?done=all", { waiting: [email], done })).panel();
    expect(all).toContain("|Done|Show fewer|");
    expect(all).toContain("done5");
  });

  it("says that nothing waits", async () => {
    expect((await inbox("/inbox")).panel()).toContain("|Waiting for you|Nothing right now|");
  });

  it("leaves out what was just answered here, also while the server still lists it", async () => {
    const at = await inbox("/inbox", { waiting: [card("plan"), email] });
    answeredItems.add("approval:email", NOW.getTime());
    expect(at.panel()).not.toContain("|Send “");
    expect(at.open()).toBe("Save plan.md?");
  });
});
