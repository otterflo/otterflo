import { describe, expect, it } from "vitest";
import { ANSWERED_MS, AnsweredItems } from "../answered";
import { itemInAddress, itemToOpen, MOVE_MS, OpenItemClock } from "../open-item";
import { answersUnread, clickedUnread, READ_FIRST_MS, selectionAfter } from "../rows";
import { validateInboxSearch } from "../search";

const row = (key: string) => ({ key, at: "2026-12-27T09:00:00.000Z" });
const EMAIL = "approval:7c9e6679-7425-40de-944b-e07fc1f90ae7";
const POST = "approval:0b0f2d5e-66a1-4c1e-9d6f-1f7c8f0a2b3c";

describe("the open item in the address", () => {
  it("is read for every kind of key", () => {
    const keys = [EMAIL, "agents:connection:c-1", "agents:merge-all", "review:run-9", "instructions:outcome:i-1", "memory:m_4f0e", "run_place:run-7", "new_columns:c.orders"];
    for (const item of keys) expect(itemInAddress(validateInboxSearch({ item }))).toBe(item);
    expect(validateInboxSearch({ item: "<script>" }).item).toBeUndefined();
    expect(validateInboxSearch({ item: 7 }).item).toBeUndefined();
  });

  it("is a lead's group for the address a notification has", () => {
    expect(itemInAddress(validateInboxSearch({ lead: "run-lead" }))).toBe("agents:run-lead");
    expect(itemInAddress(validateInboxSearch({ lead: "connection:c-1" }))).toBe("agents:connection:c-1");
  });

  it("is the first that waits when the address names none", () => {
    expect(itemToOpen({}, [row(EMAIL), row(POST)])).toBe(EMAIL);
    expect(itemToOpen({}, [])).toBeNull();
  });

  it("never changes by itself: it stays when it leaves the list, and when a newer one comes", () => {
    const search = { item: EMAIL };
    expect(itemToOpen(search, [row(EMAIL), row(POST)])).toBe(EMAIL);
    expect(itemToOpen(search, [row(POST)])).toBe(EMAIL);
    expect(itemToOpen(search, [row("approval:newer"), row(EMAIL)])).toBe(EMAIL);
    expect(itemToOpen(search, [])).toBe(EMAIL);
  });
});

describe("when the open item may be answered", () => {
  const press = (at: number) => ({ key: "Enter", code: "Enter", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, timeStamp: at });
  const click = (at: number) => ({ detail: 1, timeStamp: at });
  /** Whether a key and a click at this moment answer the open item. */
  const answers = (clock: OpenItemClock, at: number) => {
    const since = clock.since(at);
    const byKey = !answersUnread(press(at), since, "mac");
    expect(!clickedUnread(click(at), since)).toBe(byKey);
    return byKey;
  };

  it("waits until there was time to read one that came by itself", () => {
    const clock = new OpenItemClock();
    clock.show(EMAIL, 10_000);
    expect(answers(clock, 10_000 + READ_FIRST_MS - 1)).toBe(false);
    expect(answers(clock, 10_000 + READ_FIRST_MS)).toBe(true);
  });

  it("answers one the person picked at once, but not one whose yes goes out", () => {
    const clock = new OpenItemClock();
    clock.ask("join:1", 20_000, true);
    clock.show("join:1", 20_040);
    expect(answers(clock, 20_050)).toBe(true);

    clock.ask(EMAIL, 30_000, true);
    clock.show(EMAIL, 30_040, true);
    expect(answers(clock, 30_050)).toBe(false);
    expect(answers(clock, 30_040 + READ_FIRST_MS)).toBe(true);
  });

  it("answers nothing from the moment another one is asked for until the page shows it", () => {
    const clock = new OpenItemClock();
    clock.show(EMAIL, 0, true);
    expect(answers(clock, 5_000)).toBe(true);
    // J, and ⌘↵ before the page moved: it was meant for neither.
    clock.ask(POST, 5_000, true);
    expect(answers(clock, 5_001)).toBe(false);
    expect(answers(clock, 5_900)).toBe(false);
    clock.show(POST, 5_950);
    expect(answers(clock, 5_960)).toBe(true);
  });

  it("gives the item back when the move never came", () => {
    const clock = new OpenItemClock();
    clock.show(EMAIL, 0);
    clock.ask(POST, 5_000, true);
    expect(answers(clock, 5_000 + MOVE_MS)).toBe(true);
  });

  it("holds a second yes back after an answer, whether another one is next or none", () => {
    const clock = new OpenItemClock();
    clock.show(EMAIL, 0);
    clock.ask(POST, 5_000, false);
    expect(answers(clock, 5_010)).toBe(false);
    clock.show(POST, 5_020);
    expect(answers(clock, 5_030)).toBe(false);
    expect(answers(clock, 5_020 + READ_FIRST_MS)).toBe(true);
    clock.ask(null, 9_000, false);
    expect(answers(clock, 9_010)).toBe(false);
  });

  it("starts the time to read again when what there is to read comes later", () => {
    const clock = new OpenItemClock();
    clock.show(EMAIL, 0);
    clock.read(4_000);
    expect(answers(clock, 4_000 + READ_FIRST_MS - 1)).toBe(false);
    expect(answers(clock, 4_000 + READ_FIRST_MS)).toBe(true);
    // Not for one the person picked, whose yes changes nothing outside: it can be answered at once.
    clock.ask("join:1", 20_000, true);
    expect(clock.show("join:1", 20_010)).toBe(true);
    clock.read(20_020);
    expect(answers(clock, 20_030)).toBe(true);
  });

  it("asks nothing of a click on the item that is open already", () => {
    const clock = new OpenItemClock();
    clock.show(EMAIL, 0);
    clock.ask(EMAIL, 5_000, true);
    expect(answers(clock, 5_001)).toBe(true);
  });
});

describe("what was just answered", () => {
  it("is gone from the list at once, and the next one opens", () => {
    const answered = new AnsweredItems();
    const list = [row(EMAIL), row(POST)];
    answered.add(EMAIL, 1_000);
    expect(list.filter((each) => !answered.keys().has(each.key))).toEqual([row(POST)]);
    expect(selectionAfter(list, EMAIL)).toBe(POST);
  });

  it("is forgotten once the list is without it, so the same key can wait again", () => {
    const answered = new AnsweredItems();
    let told = 0;
    const stop = answered.subscribe(() => told++);
    answered.add("agents:run-lead", 1_000);
    answered.listed([row("agents:run-lead"), row(POST)], 2_000);
    expect(answered.keys().has("agents:run-lead")).toBe(true);
    expect(told).toBe(1);
    answered.listed([row(POST)], 3_000);
    expect(answered.keys().size).toBe(0);
    expect(told).toBe(2);
    stop();
    answered.add(POST, 4_000);
    expect(told).toBe(2);
  });

  it("waits again after Undo, and when the answer didn't take", () => {
    const answered = new AnsweredItems();
    answered.add("review:run-1", 1_000);
    answered.back("review:run-1");
    expect(answered.keys().size).toBe(0);

    answered.add(POST, 1_000);
    answered.listed([row(POST)], 1_000 + ANSWERED_MS - 1);
    expect(answered.keys().has(POST)).toBe(true);
    answered.listed([row(POST)], 1_000 + ANSWERED_MS);
    expect(answered.keys().has(POST)).toBe(false);
  });
});
