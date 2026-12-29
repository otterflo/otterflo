import { describe, expect, it } from "vitest";
import { parseApproval, type Approval } from "@/features/chats/run-types";
import { cloudLimitLine, parseCloudLimitNotices } from "@/features/cloud/limit-notices";
import { instructionsLine, instructionsRows } from "@/features/instructions/model";
import type { InstructionsRequest } from "@/features/instructions/types";
import { memoryLine } from "@/features/memory/rows";
import type { MemorySuggestion } from "@/features/memory/types";
import { requestLine } from "@/features/plugins/inbox-rows";
import type { PluginRequest } from "@/features/plugins/types";
import { noticeLine } from "@/features/routines/notices";
import type { RoutineNotice } from "@/features/routines/types";
import { runPlaceLine, type RunPlaceRow } from "@/features/run-locations/run-place-rows";
import { newColumnsLine, type NewColumnsNotice } from "@/features/sources/new-columns";
import { spendLine, spendPlace, type SpendInboxItem } from "@/features/spend/inbox-data";
import { parseSpendRequest } from "@/features/spend/requests";
import { agentsLine, mergeAllLine } from "@/features/swarms/inbox-line";
import type { InboxJoinRequest } from "@/features/workspaces/api";
import { joinRequestLine } from "@/features/workspaces/inbox-rows";
import { INBOX_ROW_KINDS } from "../row-registry";
import type { InboxLine, InboxLineContext } from "../rows";

/*
 * Every other feature's items as lines in the Inbox's side panel: what they say, whose team they are
 * about, and how they ended.
 */

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const DANA = { userId: "u-dana", name: "Dana Brooks" };
const context = (handled = false): InboxLineContext => ({ viewerId: ALEX.userId, handled, teamOf: ({ routineId, taskId, chatId }) => (routineId ? "t-sales" : taskId ? "t-dev" : chatId ? "t-chat" : null) });
const at = "2026-12-26T09:00:00.000Z";
/** The words of a line, as the panel sets them: the title, then what stands under it. */
const words = (line: InboxLine) => [line.title, [line.from, line.note].filter(Boolean).join(" · "), line.tag?.label ?? null];

it("every kind of item says what it is in the side panel", () => {
  expect(INBOX_ROW_KINDS.map((kind) => [kind.id, typeof kind.line])).toEqual(INBOX_ROW_KINDS.map((kind) => [kind.id, "function"]));
});

describe("budgets", () => {
  const budget = { id: "b-1", scope: "team", name: "Marketing", teamId: "t-mkt", userId: null } as const;
  const request = (more: object = {}) =>
    parseSpendRequest({
      id: "q-1",
      status: "pending",
      role: "approver",
      budget: { ...budget, month: "2026-12", limitCents: 5000, raisedCents: 0, spentCents: 5000, heldCents: 0 },
      month: "2026-12",
      askedBy: DANA,
      run: { kind: "task", taskId: "MKT-1", title: "Plan the launch", agent: { id: "otterflo", name: "Otterflo" }, maxCostCents: 500, maxMinutes: 30 },
      allowCents: 500,
      spenders: [],
      createdAt: at,
      expiresAt: at,
      ...more,
    })!;
  const item = (kind: SpendInboxItem["kind"], more: object = {}) => ({ kind, key: "k", at, request: request(more) }) as unknown as SpendInboxItem;

  it("someone asks for more, and what was answered", () => {
    const line = spendLine(item("spend_request"), context());
    expect(line).toMatchObject({ face: { person: { name: "Dana Brooks" } }, from: "Dana Brooks", teamId: "t-mkt", tag: { tone: "red", label: "Over budget" } });
    expect(spendLine(item("spend_request", { status: "raised", raisedCents: 5000, decidedBy: ALEX, decidedAt: at }), context(true))).toMatchObject({ note: "You raised it by $50", tag: null });
    expect(spendLine(item("spend_request", { status: "denied", decidedBy: DANA, decidedAt: at }), context(true)).note).toBe("Dana said no");
    expect(spendPlace(item("spend_request"))?.label).toBe("Open the task");
  });

  it("a budget that is spent is red, one at 80% isn't yet", () => {
    const notice = (kind: string) => ({ kind: "budget_notice", key: "k", at, notice: { id: "n-1", kind, budget, month: "2026-12", limitCents: 5000, spentCents: 5000, createdAt: at, doneAt: null } }) as unknown as SpendInboxItem;
    expect(words(spendLine(notice("budget_spent"), context()))).toEqual(["Marketing reached its December budget", "Budgets", "Over budget"]);
    expect(words(spendLine(notice("budget_80"), context()))).toEqual(["Marketing is at 80% of its December budget", "Budgets", null]);
    expect(spendPlace(notice("budget_spent"))?.label).toBe("Open budgets");
  });
});

it("someone who wants to join, with their address", () => {
  const entry = (more: object = {}) => ({ request: { id: "j-1", status: "pending", person: { userId: "u-riley", name: "Riley Moore", email: "riley@acme.example", emailVerified: true, image: null }, answeredBy: null, createdAt: at, ...more }, handledAt: null }) as unknown as InboxJoinRequest;
  expect(words(joinRequestLine({ key: "k", at, entry: entry() }, context()))).toEqual(["Riley Moore wants to join", "riley@acme.example", null]);
  expect(words(joinRequestLine({ key: "k", at, entry: entry({ status: "approved", answeredBy: ALEX }) }, context(true)))).toEqual(["Riley Moore wanted to join", "riley@acme.example · You let them in", null]);
});

it("a routine that paused, in its routine's team folder", () => {
  const notice: RoutineNotice = { id: "n-1", kind: "routine_paused", reason: "failures", message: "It failed 3 times in a row.", routine: { id: "rt-1", name: "Morning brief", owner: ALEX }, createdAt: at, doneAt: null };
  const line = noticeLine({ key: "k", at, notice }, context());
  expect(line).toMatchObject({ from: "Routines", note: "It failed 3 times in a row.", teamId: "t-sales" });
  expect(line.title).toContain("Morning brief");
});

it("new columns, and that nobody sees them yet", () => {
  const notice = (policy: string) => ({ id: "n-1", database: { id: "d-1", name: "Orders", teamId: "t-data" }, policy, counts: { columns: 2, visible: 0, masked: 0, hidden: 2 }, columns: [], truncated: false, createdAt: at, doneAt: null }) as unknown as NewColumnsNotice;
  expect(newColumnsLine({ key: "k", at, notice: notice("hidden") }, context())).toMatchObject({ title: "2 new columns in Orders", from: "Databases", teamId: "t-data", tag: { tone: "gray", label: "Hidden" } });
  expect(newColumnsLine({ key: "k", at, notice: notice("hidden") }, context(true)).tag).toBeNull();
});

it("a plan's limit, by where it is changed", () => {
  const [notice] = parseCloudLimitNotices([{ id: "n-1", service: "plugins", meter: "calls", resetsAt: "2027-01-01T00:00:00.000Z", createdAt: at, canManage: true, manageUrl: null, linkedBy: null, doneAt: null }]);
  const line = cloudLimitLine({ key: "k", at, notice: notice!, hosted: false }, context());
  expect(line).toMatchObject({ from: "Otterflo Cloud", tag: { tone: "red", label: "Plan limit" } });
  expect(line.note).toMatch(/^Resets /);
  expect(cloudLimitLine({ key: "k", at, notice: notice!, hosted: true }, context()).from).toBe("Billing");
});

it("someone asks to connect an app for their team", () => {
  const request = (more: Partial<PluginRequest> = {}): PluginRequest => ({ id: "p-1", provider: "notion", providerName: "Notion", group: "files_and_data", requestedBy: { userId: "u-quinn", name: "Quinn Foster" }, createdAt: at, connectedAt: null, doneAt: null, team: { teamId: "t-mkt", name: "Marketing" }, ...more });
  expect(requestLine({ key: "k", at, request: request() }, context())).toMatchObject({ face: { person: { name: "Quinn Foster" } }, title: "Quinn Foster asks to connect Notion", from: "Marketing", note: null, teamId: "t-mkt" });
  expect(requestLine({ key: "k", at, request: request({ declinedAt: at, declinedBy: ALEX }) }, context(true)).note).toBe("You said no");
  expect(requestLine({ key: "k", at, request: request({ connectedAt: at }) }, context(true)).note).toBe("Connected");
});

it("work that waits for a computer, beside its own chat", () => {
  const card = (more: object = {}) => ({ runId: "r-1", runKind: "chat", chatId: "c-1", taskId: null, agent: { id: "claude-code", name: "Claude Code" }, waiting: { for: { name: "Alex's MacBook Pro" }, reason: "asleep", since: at, offers: [] }, ...more }) as unknown as RunPlaceRow["card"];
  expect(runPlaceLine({ key: "k", at, card: card() }, context())).toMatchObject({ title: "Waiting for Alex's MacBook Pro", from: "Claude Code", note: "A chat", teamId: "t-chat", chatId: "c-1" });
  expect(runPlaceLine({ key: "k", at, card: card({ taskId: "DEV-4", runKind: "task" }) }, context())).toMatchObject({ note: "DEV-4", teamId: "t-dev", chatId: null });
  expect(runPlaceLine({ key: "k", at, card: card() }, context(true)).note).toBe("You kept it waiting");
});

describe("a change of instructions", () => {
  const item = (more: object = {}) =>
    ({ id: "i-1", kind: "instructions_request", status: "pending", scope: "team", team: { id: "t-mkt", name: "Marketing" }, asker: { person: DANA, agent: null, runId: null }, decidedBy: null, message: null, diff: [], createdAt: at, decidedAt: null, doneAt: null, expiresAt: at, ...more }) as unknown as InstructionsRequest;

  it("asks an admin, and says how it ended", () => {
    expect(instructionsLine({ key: "k", at, item: item() }, context())).toMatchObject({ face: { person: { name: "Dana Brooks" } }, note: null, teamId: "t-mkt" });
    expect(instructionsLine({ key: "k", at, item: item({ status: "approved", decidedBy: ALEX }) }, context(true)).note).toBe("You approved it");
    const outcome = item({ kind: "instructions_outcome", status: "denied", decidedBy: DANA, message: "Not for every team" });
    expect(words(instructionsLine({ key: "k", at, item: outcome }, context()))).toEqual(["Dana Brooks declined your change", "Marketing's instructions · Not for every team", null]);
  });

  it("the person's own waits for an admin, so it isn't in their Inbox until it is answered", () => {
    const own = item({ kind: "instructions_outcome", status: "pending" });
    expect(instructionsRows([own], [own])).toEqual({ needsYou: [], handled: [] });
    const answered = item({ kind: "instructions_outcome", status: "approved", decidedBy: DANA, decidedAt: at });
    expect(instructionsRows([answered], []).needsYou).toHaveLength(1);
  });
});

it("something to remember, in the words it would have", () => {
  const item = { id: "m-1", kind: "memory_suggestion", scope: "team", team: { id: "t-mkt", name: "Marketing" }, project: null, text: "Launches go out on Tuesdays", source: null, asker: { person: ALEX, agent: { id: "otterflo", name: "Otterflo" }, runId: null }, from: "extraction", status: "pending", createdAt: at } as unknown as MemorySuggestion;
  expect(memoryLine({ key: "k", at, item })).toMatchObject({ face: { agent: { id: "otterflo" } }, title: "Remember for Marketing?", from: "Otterflo", note: "Launches go out on Tuesdays", teamId: "t-mkt" });
});

describe("what the subagents of one lead ask", () => {
  const card = (id: string, tool: string, title: string, input: object = {}): Approval =>
    parseApproval({ id, runId: `r-${id}`, tool, title, details: "", input, requestedFor: ALEX, createdAt: at, status: "pending", run: { kind: "task", chatId: null, taskId: "DEV-12", agent: { id: "codex", name: "Codex" } } })!;
  const lead = { runId: "r-lead", connectionId: null, agent: { id: "claude-code", name: "Claude Code" }, kind: "task" as const, chatId: null, taskId: "DEV-9", title: "Ship the export" };

  it("counts it, under the task they work for", () => {
    const cards = [card("1", "git_push", "Push 1 commit"), card("2", "git_push", "Push 2 commits"), card("3", "ask_person", "Which color?")];
    expect(words(agentsLine({ lead, cards }, context()))).toEqual(["Claude Code's agents ask 3 things", "DEV-9 Ship the export · 2 pushes · 1 question", null]);
    expect(agentsLine({ lead, cards }, context())).toMatchObject({ teamId: "t-dev", chatId: null });
    expect(agentsLine({ lead: { ...lead, taskId: null, chatId: "c-1", kind: "chat" }, cards }, context())).toMatchObject({ teamId: "t-chat", chatId: "c-1" });
  });

  it("one alone says what it asks", () => {
    expect(words(agentsLine({ lead, cards: [card("1", "git_push", "Push 1 commit to acme-app")] }, context()))).toEqual(["Push 1 commit to acme-app?", "DEV-9 Ship the export · Codex", null]);
  });

  it("pull requests that can all go in, by number", () => {
    const line = mergeAllLine([card("1", "ask_to_merge", "Merge #217", { number: 217 }), card("2", "ask_to_merge", "Merge #218", { number: 218 })]);
    expect(words(line)).toEqual(["Merge 2 pull requests?", "#217, #218", null]);
  });
});
