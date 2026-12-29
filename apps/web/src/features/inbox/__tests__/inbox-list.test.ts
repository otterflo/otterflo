import { describe, expect, it } from "vitest";
import { byTeam, countWords, doneShown, inboxEntries, narrowed, senders, type InboxEntry } from "../inbox-list";
import type { InboxLine, InboxRow, InboxRowKind, InboxRows } from "../rows";
import { validateInboxSearch } from "../search";
import { JUST_YOU } from "../teams";

/*
 * The one list the side panel draws and the page opens from: every kind's rows by time, and what the
 * address narrows them to.
 */

interface Row extends InboxRow {
  title?: string;
  team?: string | null;
  by?: string;
  cards?: string[];
}

const CONTEXT = { viewerId: "u-alex", teamOf: () => null };
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 27, 9, minutes)).toISOString();

function kind(id: string, more: Partial<InboxRowKind<Row>> = {}): InboxRowKind {
  return {
    id,
    useRows: () => ({ loaded: true, handledLoaded: true, needsYou: [], handled: [] }),
    line: (row: Row, { handled }: { handled: boolean }): InboxLine => ({ face: { icon: "inbox" }, title: row.title ?? row.key, from: id, note: handled ? "over" : null, teamId: row.team ?? null }),
    crumbs: () => [],
    sender: (row: Row) => (row.by ? { id: row.by, label: row.by, face: { icon: "agent" } } : null),
    View: () => null,
    ...more,
  } as unknown as InboxRowKind;
}
const cards = kind("approvals", { approval: true });
const agents = kind("agents", { holds: (row, key) => Boolean(row.cards?.includes(key)), sender: undefined });
const joins = kind("join-requests", { sender: undefined });
const rows = (needsYou: Row[], handled: Row[] = []): InboxRows<InboxRow> => ({ loaded: true, handledLoaded: true, needsYou, handled });
const keys = (entries: readonly InboxEntry[]) => entries.map((entry) => entry.key);

describe("the Inbox's one list", () => {
  it("has every kind by time, newest first, each with its own words", () => {
    const { waiting, handled } = inboxEntries(
      [
        { kind: cards, rows: rows([{ key: "approval:1", at: at(1) }, { key: "approval:3", at: at(3) }], [{ key: "approval:0", at: at(0) }]) },
        { kind: joins, rows: rows([{ key: "join:2", at: at(2), title: "Casey Reed wants to join" }]) },
      ],
      CONTEXT,
    );
    expect(keys(waiting)).toEqual(["approval:3", "join:2", "approval:1"]);
    expect(waiting[1]).toMatchObject({ handled: false, line: { title: "Casey Reed wants to join", from: "join-requests", note: null } });
    expect(handled[0]).toMatchObject({ key: "approval:0", handled: true, line: { note: "over" } });
  });

  it("counts an item both lists have by what happened last", () => {
    const { waiting, handled } = inboxEntries(
      [{ kind: cards, rows: rows([{ key: "answered", at: at(1) }, { key: "back", at: at(9) }], [{ key: "answered", at: at(5) }, { key: "back", at: at(5) }]) }],
      CONTEXT,
    );
    expect([keys(waiting), keys(handled)]).toEqual([["back"], ["answered"]]);
  });
});

describe("what the address narrows it to", () => {
  const { waiting } = inboxEntries(
    [
      { kind: cards, rows: rows([{ key: "approval:1", at: at(1), by: "otterflo", team: "sales" }, { key: "approval:2", at: at(2), by: "claude-code" }, { key: "approval:3", at: at(3), by: "claude-code", team: "dev" }]) },
      { kind: agents, rows: rows([{ key: "agents:lead", at: at(3), cards: ["approval:2", "approval:3"], team: "dev" }]) },
      { kind: joins, rows: rows([{ key: "join:4", at: at(4) }]) },
    ],
    CONTEXT,
  );

  it("lists a lead's group in place of the cards it holds", () => {
    expect(keys(narrowed(waiting, {}))).toEqual(["join:4", "agents:lead", "approval:1"]);
  });

  it("keeps the agents' cards alone for Only approvals, and each of one agent's for From", () => {
    expect(keys(narrowed(waiting, { show: "approvals" }))).toEqual(["approval:3", "approval:2", "approval:1"]);
    expect(keys(narrowed(waiting, { from: "claude-code" }))).toEqual(["approval:3", "approval:2"]);
    expect(keys(narrowed(waiting, { from: "nobody" }))).toEqual([]);
  });

  it("keeps one team folder's, or the person's own", () => {
    expect(keys(narrowed(waiting, { team: "dev" }))).toEqual(["agents:lead"]);
    expect(keys(narrowed(waiting, { team: "sales" }))).toEqual(["approval:1"]);
    expect(keys(narrowed(waiting, { team: JUST_YOU }))).toEqual(["join:4"]);
  });

  it("says who has something waiting, the most first, and keeps the one that is looked for", () => {
    expect(senders({ waiting, handled: [] }, undefined).map(({ id, count }) => [id, count])).toEqual([
      ["claude-code", 2],
      ["otterflo", 1],
    ]);
    expect(senders({ waiting: [], handled: waiting }, "otterflo")).toMatchObject([{ id: "otterflo", count: 0 }]);
    expect(senders({ waiting: [], handled: [] }, "gone")).toMatchObject([{ id: "gone", label: "gone", count: 0 }]);
  });

  it("counts what waits in each team folder", () => {
    expect([...byTeam(narrowed(waiting, {}))]).toEqual([
      ["dev", 1],
      ["sales", 1],
    ]);
    // The server lists at most 200 of a kind.
    expect([countWords(0), countWords(12), countWords(200), countWords(340)]).toEqual([0, 12, "200+", "200+"]);
  });
});

describe("what was handled", () => {
  const handled = Array.from({ length: 9 }, (_, n) => ({ key: `approval:${n}` }) as InboxEntry);

  it("shows the latest few, and everything after See all", () => {
    expect(keys(doneShown(handled, {}))).toEqual(["approval:0", "approval:1", "approval:2", "approval:3"]);
    expect(doneShown(handled, { done: "all" })).toHaveLength(9);
  });

  it("opens whole for an address from before it had a list of its own, together with any filter", () => {
    expect(validateInboxSearch({ show: "done", from: "claude-code" })).toMatchObject({ show: undefined, done: "all", from: "claude-code" });
    expect(validateInboxSearch({ show: "approvals", done: "all" })).toMatchObject({ show: "approvals", done: "all" });
    // Reviews left the Inbox, so an old link to them opens what waits.
    expect(validateInboxSearch({ show: "review" })).toMatchObject({ show: undefined, done: undefined });
  });
});
