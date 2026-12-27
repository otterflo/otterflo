import { describe, expect, it } from "vitest";
import { spendInboxItems, type BudgetNotice } from "@/features/spend/inbox-data";
import { parseSpendRequest, type SpendRequest } from "@/features/spend/requests";
import { answersUnread, clickedUnread, inboxKeyAction, mergeNewestFirst, moveSelection, READ_FIRST_MS, selectionAfter, type InboxRow } from "../rows";

/*
 * The Inbox's one list (W24): its own rows and the rows other features register, by time, with
 * one selection that J and K (or ↓ ↑) move through every kind.
 */

const marketing = { id: "b-mkt", scope: "team", name: "Marketing", teamId: "t-1", userId: null } as const;

function request(id: string, createdAt: string): SpendRequest {
  return parseSpendRequest({
    id,
    status: "pending",
    role: "approver",
    budget: { ...marketing, month: "2026-11", limitCents: 100, raisedCents: 0, spentCents: 100, heldCents: 0 },
    month: "2026-11",
    askedBy: { userId: "u-casey", name: "Casey Carter" },
    run: { kind: "task", taskId: "MKT-1", title: "Plan", agent: { id: "otterflo", name: "Otterflo" }, maxCostCents: 500, maxMinutes: 30 },
    allowCents: 500,
    spenders: [],
    createdAt,
    expiresAt: "2026-11-30T10:00:00.000Z",
  })!;
}

function notice(id: string, createdAt: string): BudgetNotice {
  return { id, kind: "budget_warning", budget: { id: "b-sales", scope: "team", name: "Sales", teamId: "t-2", userId: null }, month: "2026-11", limitCents: 100, spentCents: 80, createdAt, doneAt: null };
}

/** The Inbox's own rows, as ./use-inbox.ts keys them. */
const own = (key: string, at: string): InboxRow & { from: string } => ({ key, at, from: "inbox" });

/** Spend's rows, as its row kind lists them (features/spend/inbox-data.ts). */
const spend = spendInboxItems({
  requests: [request("r-1", "2026-11-23T09:30:00.000Z")],
  notices: [notice("n-1", "2026-11-23T07:00:00.000Z")],
}).needsYou.map((item) => ({ key: item.key, at: item.at, from: "spend" }));

const approval = own("approval:a-1", "2026-11-23T10:00:00.000Z");
const review = own("review:run-9", "2026-11-23T08:00:00.000Z");
const access = own("access_request:x-1", "2026-11-23T09:45:00.000Z");

describe("the Inbox's list", () => {
  it("puts every kind in one list by time, newest first, not spend's rows on top", () => {
    const rows = mergeNewestFirst([approval, review, access], spend);
    expect(rows.map((row) => row.key)).toEqual([
      "approval:a-1", // 10:00
      "access_request:x-1", // 09:45
      "spend_request:r-1", // 09:30
      "review:run-9", // 08:00
      "budget_notice:n-1", // 07:00
    ]);
  });

  it("keeps rows from the same moment in the order they came, and lists a key once", () => {
    const at = "2026-11-23T09:00:00.000Z";
    const rows = mergeNewestFirst<InboxRow>([own("approval:a", at), own("review:b", at)], [{ key: "spend_request:c", at }, { key: "approval:a", at: "2026-11-24T00:00:00.000Z" }]);
    expect(rows.map((row) => row.key)).toEqual(["approval:a", "review:b", "spend_request:c"]);
  });

  it("puts a row with no time last", () => {
    expect(mergeNewestFirst([own("review:old", "")], [approval]).map((row) => row.key)).toEqual(["approval:a-1", "review:old"]);
  });
});

describe("the Inbox's keys", () => {
  const key = (name: string, modifiers: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
    key: name,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  });

  it("moves with J and K or the arrows, opens with ↵, and leaves keys with a modifier to the row's buttons", () => {
    expect(inboxKeyAction(key("j"))).toBe("next");
    expect(inboxKeyAction(key("ArrowDown"))).toBe("next");
    expect(inboxKeyAction(key("k"))).toBe("previous");
    expect(inboxKeyAction(key("ArrowUp"))).toBe("previous");
    expect(inboxKeyAction(key("Enter"))).toBe("open");
    // ⌘↵ answers or marks done the selected row; ⌘⌫ denies; ⇧J is someone typing.
    expect(inboxKeyAction(key("Enter", { metaKey: true }))).toBeNull();
    expect(inboxKeyAction(key("Backspace", { metaKey: true }))).toBeNull();
    expect(inboxKeyAction(key("J", { shiftKey: true }))).toBeNull();
    expect(inboxKeyAction(key("x"))).toBeNull();
  });

  it("moves one selection through every kind of row, and stays put at either end", () => {
    const rows = mergeNewestFirst([approval, review, access], spend);
    // Key presses as the page takes them, from the first row it selects.
    const press = (start: string | null, keys: string[]) =>
      keys.reduce<string[]>(
        (seen, name) => {
          const action = inboxKeyAction(key(name));
          const at = seen[seen.length - 1] ?? null;
          return [...seen, action === "next" || action === "previous" ? moveSelection(rows, at, action === "next" ? 1 : -1)! : at!];
        },
        start ? [start] : [],
      );
    expect(press("approval:a-1", ["j", "ArrowDown", "j", "j", "j", "k", "ArrowUp"])).toEqual([
      "approval:a-1",
      "access_request:x-1",
      "spend_request:r-1",
      "review:run-9",
      "budget_notice:n-1",
      "budget_notice:n-1",
      "review:run-9",
      "spend_request:r-1",
    ]);
    expect(moveSelection(rows, "approval:a-1", -1)).toBe("approval:a-1");
    // Nothing selected yet (or a row that left): the first.
    expect(moveSelection(rows, null, 1)).toBe("approval:a-1");
    expect(moveSelection(rows, "approval:gone", 1)).toBe("approval:a-1");
    expect(moveSelection([], null, 1)).toBeNull();
  });

  it("gives the selection to the next waiting row once one is answered or marked done, whatever its kind", () => {
    const waiting = mergeNewestFirst([approval, review, access], spend);
    expect(selectionAfter(waiting, "access_request:x-1")).toBe("spend_request:r-1");
    expect(selectionAfter(waiting, "spend_request:r-1")).toBe("review:run-9");
    // The last one: the one before it.
    expect(selectionAfter(waiting, "budget_notice:n-1")).toBe("review:run-9");
    expect(selectionAfter([spend[0]!], "spend_request:r-1")).toBeNull();
  });
});

describe("a row that opened by itself", () => {
  const press = (key: string, timeStamp: number, modifiers: Partial<Record<"metaKey" | "ctrlKey" | "altKey", boolean>>) => ({
    key,
    code: key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    timeStamp,
    ...modifiers,
  });
  const openedAt = 5_000;

  it("takes no answer until there was time to read it: the key was for the row before it", () => {
    for (const after of [-20, 0, 250, READ_FIRST_MS - 1]) {
      const at = openedAt + after;
      expect(answersUnread(press("Enter", at, { metaKey: true }), openedAt, "mac")).toBe(true);
      expect(answersUnread(press("Enter", at, { metaKey: true, altKey: true }), openedAt, "mac")).toBe(true);
      expect(answersUnread(press("Backspace", at, { metaKey: true }), openedAt, "mac")).toBe(true);
      expect(answersUnread(press("Enter", at, { ctrlKey: true }), openedAt, "other")).toBe(true);
    }
    expect(answersUnread(press("Enter", openedAt + READ_FIRST_MS, { metaKey: true }), openedAt, "mac")).toBe(false);
  });

  it("still moves and opens at once, and one the person picked is theirs to answer", () => {
    expect(answersUnread(press("j", openedAt, {}), openedAt, "mac")).toBe(false);
    expect(answersUnread(press("Enter", openedAt, {}), openedAt, "mac")).toBe(false);
    expect(answersUnread(press("Enter", openedAt, { metaKey: true }), null, "mac")).toBe(false);
  });

  it("takes no click on its buttons before that either: the pointer still stands where it answered the row before", () => {
    expect(clickedUnread({ detail: 1, timeStamp: openedAt + 250 }, openedAt)).toBe(true);
    expect(clickedUnread({ detail: 1, timeStamp: openedAt + READ_FIRST_MS }, openedAt)).toBe(false);
    // A key that presses a button has its own rule, above.
    expect(clickedUnread({ detail: 0, timeStamp: openedAt + 250 }, openedAt)).toBe(false);
  });
});

describe("a double click in the list", () => {
  it("presses nothing with its second half, also in a row its first half opened", () => {
    expect(clickedUnread({ detail: 1, timeStamp: 5_000 }, null)).toBe(false);
    expect(clickedUnread({ detail: 2, timeStamp: 5_200 }, null)).toBe(true);
    expect(clickedUnread({ detail: 2, timeStamp: 9_000 }, 5_000)).toBe(true);
  });
});
