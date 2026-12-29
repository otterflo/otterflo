import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appAt, ALEX, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { parseApproval, type Approval } from "@/features/chats/run-types";
import { EMAIL_CARD, POST_CARD } from "@/features/plugins/__tests__/fixtures";
import { ASK_PERSON, ASK_TO_MERGE } from "@/features/swarms/fixtures";
import { emptyTree } from "@/lib/tree/tree-state";
import { ApprovalPageCard, endOf } from "../approval-view";

/*
 * An agent's card as a page of its own: how long there is for an answer, which answers it has, and what
 * stands in their place once it is over.
 */

vi.stubGlobal("localStorage", memoryStorage());
vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<typeof import("@/lib/storage/workspace-storage")>()), useTreeState: () => emptyTree }));

const NOW = new Date(2026, 10, 27, 8, 51);
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const DAY = 24 * 60;

const card = (more: object = {}): Approval =>
  parseApproval({
    id: "a1",
    runId: "run-1",
    tool: "write_file",
    title: "Save plan.md",
    details: "Claude Code wants to save /General/plan.md.",
    input: { path: "/General/plan.md", content: "The plan" },
    requestedFor: { userId: ALEX, name: "Alex Morgan" },
    createdAt: NOW.toISOString(),
    status: "pending",
    expiresAt: later(4),
    run: { kind: "chat", chatId: "chat-1", taskId: null, agent: { id: "claude-code", name: "Claude Code" } },
    ...more,
  })!;
const email = (more: object = {}, plugin: object = {}) => card({ tool: "run_plugin_api", title: "Send this email to 3 people?", input: {}, expiresAt: later(DAY), plugin: { ...EMAIL_CARD, ...plugin }, ...more });
/** An agent on the person's own computer, which no chat here belongs to. */
const LOCAL = { runId: null, run: null, agent: { id: "claude-code", name: "Claude Code", device: "Alex’s Mac" } };

let app: Awaited<ReturnType<typeof appAt>>;
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  app = await appAt("/w/acme/inbox");
});
afterEach(() => void vi.useRealTimers());

const html = (approval: Approval, more: { gone?: boolean } = {}) => app.drawn(createElement(ApprovalPageCard, { approval, agent: null, ...more }));
/** The page's words, and its buttons in the order the keyboard comes to them. */
const words = (approval: Approval, more: { gone?: boolean } = {}) =>
  html(approval, more)
    .replace(/<[^>]+>/g, "|")
    .replace(/&#x27;/g, "'")
    .replace(/(?:\|\s*)+/g, "|");
const buttons = (approval: Approval, more: { gone?: boolean } = {}) =>
  [...html(approval, more).matchAll(/<button[^>]*data-slot="button"[^>]*>(.*?)<\/button>/g)].map(([, inside]) => inside!.replace(/<[^>]+>/g, ""));

describe("how long there is", () => {
  it("says how long its agent waits, and until when a write to an app account does", () => {
    expect(words(card())).toContain("|Claude Code waits 4 more minutes, then carries on without it|");
    expect(words(email())).toContain("|Goes out when you press Send|Waits until tomorrow, 8:51 AM|");
    expect(words(email({}, { waiting: true }))).toContain("|Waits until tomorrow, 8:51 AM|");
    // One the server has already given up on, before it says so.
    expect(words(card({ expiresAt: later(-1) }))).not.toContain("|Allow once|");
  });
});

describe("its answers", () => {
  it("are the card's own, the yes first", () => {
    expect(buttons(card())).toEqual(["Allow once", "Always allow", "Deny"]);
    expect(buttons(email())).toEqual(["Send to 3", "Edit", "Not now"]);
    expect(buttons(card({ tool: "run_plugin_api", title: "Post this?", input: {}, plugin: POST_CARD }))).toEqual(["Post now", "Edit", "Not now"]);
    expect(buttons({ ...ASK_TO_MERGE, requestedFor: { userId: ALEX, name: "Alex Morgan" } })).toEqual(["Merge", "Not yet"]);
  });

  it("have no field for a reason where a write waits: whoever wants to say why does it in the chat", () => {
    for (const each of [email(), email({}, { waiting: true }), email(LOCAL)]) {
      expect(words(each)).toContain("|Not now|");
      expect(words(each)).not.toContain("|Deny|");
    }
    expect(words(card(LOCAL))).toContain("|Deny|");
  });

  it("never offer Always allow for what goes out, nor for a run in Ask", () => {
    expect(words(email())).not.toContain("Always allow");
    expect(words(card({ run: { kind: "chat", chatId: "chat-1", taskId: null, agent: { id: "claude-code", name: "Claude Code" }, permissionMode: "ask" } }))).not.toContain("Always allow");
  });

  it("aren't there for a card whose content was cut, but for the no", () => {
    const cut = card({ input: { path: "/General/plan.md", content: "Line\n".repeat(9_000), inputTruncated: true } });
    expect(html(cut)).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Allow once/);
    expect(words(cut)).toContain("|Deny|");
  });

  it("a card the person can't read has only a no", () => {
    const hidden = card({ hidden: true, sources: ["Customer data"] });
    expect(words(hidden)).toContain("can't see what it's asking");
    expect(html(hidden)).toMatch(/<button[^>]*disabled[^>]*aria-label="Allow once: you can&#x27;t see what it asks"/);
  });
});

describe("once it is over", () => {
  const over = (approval: Approval, more: { gone?: boolean } = {}) => {
    const { gone = false } = more;
    return endOf({ approval, gone, ranOut: false, viewerId: ALEX, now: NOW });
  };

  it("keeps what it asked and says how it ended, with nothing left to press", () => {
    const sent = email({ status: "allowed", decision: "allow_once", decidedAt: later(-10), outcome: { state: "sent", at: later(-10), reason: null } });
    expect(words(sent)).toContain("|You said yes at 8:41 AM|Sent|");
    expect(words(sent)).toContain("|Hi Riley, thanks for trying Acme this week. Want 15 minutes on Thursday?|");
    expect(buttons(sent)).toEqual([]);
    expect(buttons(card({ status: "denied", decidedAt: later(-10), message: "Not on a Friday" }))).toEqual([]);
    expect(words(card({ status: "denied", decidedAt: later(-10), message: "Not on a Friday" }))).toContain("|You said no at 8:41 AM|“Not on a Friday”|");
  });

  it("says that it went out only when the server does, and why when it didn't", () => {
    const yes = { status: "allowed", decision: "allow_once", decidedAt: later(-1) };
    expect(over(email(yes))).toMatchObject({ words: "You said yes at 8:50 AM", note: undefined });
    expect(over(email({ ...yes, outcome: { state: "sending", at: null, reason: null } }))).toMatchObject({ note: "Sending", tone: undefined });
    expect(over(email({ ...yes, outcome: { state: "partly", at: later(0), reason: "2 of 3 went out." } }))).toMatchObject({ note: "2 of 3 went out.", tone: "bad" });
    expect(over(email({ ...yes, outcome: { state: "failed", at: later(0), reason: "It didn't go out: the mailbox refused it." } }))).toMatchObject({ note: "It didn't go out: the mailbox refused it.", tone: "bad" });
  });

  it("says so of one that is gone, that ran out here first, or whose pull request was merged elsewhere", () => {
    expect(over(card(), { gone: true })).toEqual({ words: "This isn't waiting anymore" });
    expect(endOf({ approval: card(), gone: false, ranOut: true, viewerId: ALEX, now: NOW })?.words).toBeTruthy();
    const merged = { ...ASK_TO_MERGE, pullRequest: { ...(ASK_TO_MERGE.pullRequest as object), state: "merged" } } as Approval;
    expect(over(merged)).not.toBeNull();
    expect(over(ASK_TO_MERGE)).toBeNull();
    expect(over(ASK_PERSON)).toBeNull();
    // What an account wouldn't tell them before, it doesn't tell them now.
    expect(words(card({ hidden: true, sources: ["Customer data"], status: "allowed", decision: "allow_once", decidedAt: later(-1) }))).toContain("|You can't see what it asked.|");
  });
});
