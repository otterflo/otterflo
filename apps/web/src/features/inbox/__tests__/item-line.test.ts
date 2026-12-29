import { describe, expect, it } from "vitest";
import { parseApproval, type Approval } from "@/features/chats/run-types";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import { parseAccessEntry } from "../access";
import { parseInboxReview } from "../api";
import { accessLine, approvalEnding, approvalLine, approvalTitle, askerName, resultLine } from "../item-line";
import type { InboxLineContext } from "../rows";

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const context = (handled = false): InboxLineContext => ({ viewerId: ALEX.userId, handled, teamOf: ({ taskId, chatId, routineId }) => (taskId ? "t-cs" : chatId === "c-1" ? "t-cs" : routineId ? "t-sales" : null) });

const card = (more: object = {}): Approval =>
  parseApproval({
    id: "a-1",
    runId: "r-1",
    tool: "git_push",
    title: "Push 3 commits to acme-app",
    details: "",
    input: {},
    requestedFor: ALEX,
    createdAt: "2026-12-26T13:51:00Z",
    status: "pending",
    run: { kind: "chat", chatId: "c-1", taskId: null, agent: { id: "otterflo", name: "Otterflo" }, title: "Exports email" },
    ...more,
  })!;
const email = (plugin: object = {}, more: object = {}) => card({ tool: "run_plugin_api", title: "Send this email to 4 people?", plugin: { ...EMAIL_CARD, ...plugin }, ...more });
const line = (approval: Approval, handled = false) => approvalLine({ approval, agent: { id: "otterflo" } }, context(handled));

/** Calls with these subjects, one each. */
const saying = (...subjects: string[]) => ({
  items: subjects.length,
  inputs: subjects.map((subject, n) => ({ to: [`one${n}@globex.example`], subject, text: "Hello" })),
  preview: { ...EMAIL_CARD.preview, paths: { to: "to", subject: "subject", body: "text" } },
});

describe("what a card asks", () => {
  it("an email by its subject, and several with their own by how many", () => {
    expect(approvalTitle(email(saying("Your notes are back")))).toBe("Send “Your notes are back”?");
    expect(approvalTitle(email(saying("Your notes\nare  back", "Your notes are back"), { title: "Send 2 emails to 2 people?" }))).toBe("Send “Your notes are back”?");
    expect(approvalTitle(email(saying("Hello Kestrel", "Hello Marlow"), { title: "Send 2 different emails to 2 people?" }))).toBe("Send 2 emails?");
    // Nothing in the subject: whom it goes to says more.
    expect(approvalTitle(email(saying(""), { title: "Send this email to reese@kestrel.example?" }))).toBe("Send this email to reese@kestrel.example?");
    expect(approvalTitle(email({}, { title: "Send this reply?" }))).toBe("Send this reply?");
  });

  it("keeps a title an agent gave it", () => {
    expect(approvalTitle(email(saying("Your notes are back"), { title: "Send the exports email?" }))).toBe("Send the exports email?");
  });

  it("a draft, a post and a message", () => {
    const draft = { ability: { id: "draft", label: "Save drafts" } };
    expect(approvalTitle(email({ ...saying("Price change"), ...draft }, { title: "Save a draft in Gmail?" }))).toBe("Save the draft “Price change”?");
    expect(approvalTitle(email({ ...saying("A", "B", "C"), ...draft }, { title: "Save 3 drafts in Gmail?" }))).toBe("Save 3 drafts?");
    const post = { preview: { kind: "post", as: "Acme", text: "We shipped it", media: [], visibility: null } };
    expect(approvalTitle(email(post, { title: "Post to LinkedIn as Acme?" }))).toBe("Post to LinkedIn?");
    expect(approvalTitle(email({ ...post, items: 3 }, { title: "Post 3 times to LinkedIn as Acme Studio?" }))).toBe("Post 3 times to LinkedIn?");
    const message = { preview: { kind: "message", to: "#support", text: "Fixed" } };
    expect(approvalTitle(email(message, { title: "Send a message in #support?" }))).toBe("Message #support?");
    expect(approvalTitle(email(message, { title: "Send 3 messages in #support?" }))).toBe("Send 3 messages in #support?");
  });

  it("a plan, a routine, a question, and anything else by its title", () => {
    expect(approvalTitle(card({ plan: { summary: "Move the pages", steps: ["Copy them"], details: null, mode: "auto", answer: null } }))).toBe("Go ahead with this plan?");
    expect(approvalTitle(card({ tool: "create_routine", title: "Make a routine", input: { name: "Weekly digest" } }))).toBe("Start the routine “Weekly digest”?");
    expect(approvalTitle(card({ tool: "ask_person", title: "Two more seats for Oakline?" }))).toBe("Two more seats for Oakline?");
    expect(approvalTitle(card())).toBe("Push 3 commits to acme-app?");
    expect(approvalTitle(card({ hidden: true, sources: ["Finance"] }))).toBe("Hidden: used Finance");
  });
});

describe("a card's line", () => {
  it("says who asks and where: the chat, or the task by its code too", () => {
    expect(line(card())).toMatchObject({ from: "Otterflo", note: "Exports email", teamId: "t-cs", chatId: "c-1" });
    const task = card({ run: { kind: "task", chatId: null, taskId: "CS-34", agent: { id: "claude-code", name: "Claude Code" }, title: "Help article: exports" } });
    expect(line(task)).toMatchObject({ from: "Claude Code", note: "CS-34 Help article: exports", teamId: "t-cs", chatId: null });
  });

  it("an agent on the person's own computer has no chat to say", () => {
    const local = card({ runId: null, run: null, agent: { id: "claude-code", name: "Claude Code", device: "Alex's Mac" } });
    expect(askerName(local)).toBe("Claude Code on Alex's Mac");
    expect(line(local)).toMatchObject({ from: "Claude Code on Alex's Mac", note: null, teamId: null, chatId: null });
  });

  it("says Sent only when it went out, and never for a yes alone", () => {
    const yes = { status: "allowed", decision: "allow_once" };
    const ended = (outcome: object | null, plugin: object = {}) => line(email(plugin, { ...yes, outcome }), true);
    const at = "2026-12-26T14:31:00Z";
    expect(ended({ state: "sent", at, reason: null })).toMatchObject({ note: null, tag: { tone: "green", label: "Sent" } });
    expect(ended({ state: "sent", at, reason: null }, { ability: { id: "draft", label: "Save drafts" } }).tag).toEqual({ tone: "green", label: "Saved" });
    expect(ended({ state: "sending", at, reason: null }).tag).toEqual({ tone: "gray", label: "Sending" });
    expect(ended({ state: "partly", at, reason: "One of 4 didn't go out." }).tag).toEqual({ tone: "red", label: "Partly sent" });
    expect(ended({ state: "failed", at, reason: "It didn't go out." }).tag).toEqual({ tone: "red", label: "Didn't go out" });
    // Its answer got lost: said not to have gone out, it would be sent twice.
    expect(ended({ state: "failed", at, reason: "We can't tell whether it went out.", unsure: true }).tag).toEqual({ tone: "red", label: "May have gone out" });
    expect(ended(null)).toMatchObject({ note: "You said yes" });
    expect(ended(null).tag).toBeUndefined();
  });

  it("says how the others ended", () => {
    expect(line(email({}, { status: "denied" }), true).note).toBe("You said not now");
    expect(line(email({}, { status: "expired" }), true).note).toBe("No answer, so it didn't go out");
    expect(line(email({ replacedBy: "a-2" }, { status: "canceled" }), true).note).toBe("A newer one took its place");
    expect(line(card({ tool: "ask_person", title: "Same price?", status: "allowed", message: "Same price", input: { title: "Same price?", options: [{ label: "Same price" }] } }), true).note).toBe("You: Same price");
    expect(line(card({ status: "allowed", decision: "allow_once" }), true).note).toBe("You allowed once");
    expect(line(card({ status: "denied", message: "Not on a Friday" }), true).note).toBe("You denied it: Not on a Friday");
  });

  it("on its page, what the agent does now", () => {
    const at = "2026-12-26T14:31:00Z";
    const ending = (more: object) => approvalEnding(card({ decidedAt: at, ...more }), "u-alex");
    expect(ending({ status: "allowed", decision: "allow_once" })).toMatchObject({ words: "You said yes", at, note: null });
    expect(ending({ status: "allowed", decision: "always_allow" })).toMatchObject({ words: "You said yes", at, note: "Otterflo won't ask about this again." });
    expect(ending({ status: "denied", message: "Not on a Friday" })).toMatchObject({ words: "You said no", at, note: "“Not on a Friday”" });
    expect(ending({ status: "expired", decidedAt: null })).toEqual({ words: "Nobody answered in time", at: null, note: "Otterflo carried on without it." });
    expect(ending({ status: "canceled", decidedAt: null })).toEqual({ words: "The run ended first", at: null });
    expect(approvalEnding(email({}, { status: "expired" }), "u-alex")).toEqual({ words: "No answer, so it didn't go out", at: null });
  });
});

describe("who asks to join a chat", () => {
  const entry = (more: object = {}, request: object = {}) =>
    parseAccessEntry({
      kind: "access_request",
      request: { id: "q-1", chatId: "c-1", access: "reply", status: "pending", requester: { userId: "u-blake", name: "Blake Parker" }, createdAt: "2026-12-26T09:00:00Z", note: "I have the numbers", ...request },
      chat: { id: "c-1", title: "Exports email", creator: ALEX },
      handledAt: null,
      ...more,
    })!;

  it("by name, with the chat's title for whoever may read it", () => {
    expect(accessLine(entry(), context())).toMatchObject({ face: { person: { name: "Blake Parker" } }, title: "Blake Parker asks to reply", from: "Exports email", note: null, chatId: "c-1", teamId: "t-cs" });
    const left = entry({ chat: { id: "c-9", title: null, creator: { userId: "u-casey", name: "Casey Reed" } } }, { access: "view" });
    expect(accessLine(left, context())).toMatchObject({ title: "Blake Parker asks to view", from: "Casey's chat", chatId: null });
    expect(accessLine(entry({ handledAt: "2026-12-26T10:00:00Z" }, { status: "approved", grantedAccess: "reply", answeredBy: ALEX }), context(true)).note).toBe("You let Blake reply");
  });

  it("a no to the person's own request, with no chat to stand beside it", () => {
    const denied = entry({ kind: "access_denied", chat: { id: "c-2", title: null, creator: { userId: "u-casey", name: "Casey Reed" } } }, { status: "denied", answeredBy: { userId: "u-casey", name: "Casey Reed" } });
    const { chatId, ...rest } = accessLine(denied, context());
    expect(rest).toMatchObject({ title: "Casey Reed said no to your request", from: "Casey's chat" });
    expect(chatId).toBeUndefined();
  });
});

describe("a routine's result", () => {
  const review = (more: object = {}, routine: object = {}) =>
    parseInboxReview({ runId: "r-5", kind: "task", taskId: "SAL-4", title: "Client report, December 21", agent: { id: "otterflo", name: "Otterflo" }, routine: { id: "rt-1", name: "Monday client report", lane: "Fernway", late: false, ...routine }, ...more })!;

  it("names the routine and its lane, and is red once it is late", () => {
    expect(resultLine(review(), context())).toEqual({ face: { icon: "routines" }, title: "Check Monday client report", from: "Routines", note: "Fernway", tag: null, teamId: "t-cs" });
    expect(resultLine(review({}, { late: true }), context()).tag).toEqual({ tone: "red", label: "Late" });
  });

  it("says who checked it only when it was the person", () => {
    expect(resultLine(review({ doneAt: "2026-12-26T10:00:00Z", handledAt: "2026-12-26T10:00:00Z" }), context(true)).note).toBe("You checked it");
    expect(resultLine(review({ handledAt: "2026-12-26T10:00:00Z" }), context(true)).note).toBe("Done");
  });
});
