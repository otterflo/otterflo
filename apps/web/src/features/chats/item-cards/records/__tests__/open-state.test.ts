import { describe, expect, it } from "vitest";
import { hashText, isOpenRecords, MAX_LISTS, openRowsIn, recordListKey, withRowOpen } from "../open-state";

describe("which record rows are open, per answer", () => {
  it("keys an answer's list by its workspace, its chat and its links", () => {
    const links = "https://app.acme.example/w/acme/tasks/MKT-1 https://app.acme.example/w/acme/tasks/MKT-2";
    expect(recordListKey("ws-acme", "chat-1", links)).toBe(recordListKey("ws-acme", "chat-1", links));
    expect(recordListKey("ws-acme", "chat-1", links)).not.toBe(recordListKey("ws-acme", "chat-2", links));
    expect(recordListKey("ws-acme", null, links)).toMatch(/^ws-acme:-:[0-9a-z]+$/);
    expect(hashText("a")).not.toBe(hashText("b"));
    expect(hashText(links)).toMatch(/^[0-9a-z]{1,7}$/);
  });

  it("knows a list the person never touched from one they closed everything in", () => {
    const store = { "ws:chat:abc": [] as string[] };
    expect(openRowsIn(store, "ws:chat:abc")).toEqual([]);
    expect(openRowsIn(store, "ws:chat:other")).toBeUndefined();
    expect(openRowsIn({}, "toString")).toBeUndefined();
  });

  it("opens and closes a row, starting from what is open now (a row open by default included)", () => {
    const opened = withRowOpen({}, "list", "row-1", true, []);
    expect(opened).toEqual({ list: ["row-1"] });
    expect(withRowOpen(opened, "list", "row-2", true, ["row-1"])).toEqual({ list: ["row-1", "row-2"] });
    // Closing the row an answer opened by default leaves it closed for good.
    expect(withRowOpen({}, "list", "row-1", false, ["row-1"])).toEqual({ list: [] });
  });

  it("keeps the newest lists only, the one just changed last", () => {
    let store = {};
    for (let index = 0; index < MAX_LISTS + 5; index++) store = withRowOpen(store, `list-${index}`, "row", true, []);
    expect(Object.keys(store)).toHaveLength(MAX_LISTS);
    expect(Object.keys(store)[0]).toBe("list-5");
    store = withRowOpen(store, "list-5", "row-2", true, ["row"]);
    expect(Object.keys(store).at(-1)).toBe("list-5");
    expect(Object.keys(store)).toHaveLength(MAX_LISTS);
  });

  it("reads back only what it wrote", () => {
    expect(isOpenRecords({ list: ["a"] })).toBe(true);
    expect(isOpenRecords({ list: [1] })).toBe(false);
    expect(isOpenRecords(["a"])).toBe(false);
    expect(isOpenRecords(null)).toBe(false);
  });
});
