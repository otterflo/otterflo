import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyEvent, emptyTree, loadTree, type TreeState } from "@/lib/tree/tree-state";
import { event, fullTree, node } from "@/test/fixtures";
import { createLookStore, isNewDesign, isNewTo, lookedAt, newestMade, type Looks } from "../seen";

/*
 * "New" on designs and artboards: made since the person last looked, and not by them, by what this
 * device remembers. The tree is a design with one artboard, made at nine.
 */

const ME = "u_alex";
const day = (time: string) => `2026-12-10T${time}:00.000Z`;
const at = (time: string) => Date.parse(day(time));
const claude = { userId: ME, name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } };
const sam = { userId: "u_sam", name: "Sam Taylor", agent: null };

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder", createdAt: day("08:00") }),
    node({ id: "d", name: "Launch post", kind: "folder", parentId: "m", rootId: "m", createdAt: day("09:00"), updatedBy: sam }),
    node({ id: "d-m", name: "design.json", parentId: "d", rootId: "m", createdAt: day("09:00"), updatedBy: sam }),
    node({ id: "d-a", name: "artboards", kind: "folder", parentId: "d", rootId: "m", createdAt: day("09:00"), updatedBy: sam }),
    node({ id: "a1", name: "post.html", parentId: "d-a", rootId: "m", createdAt: day("09:01"), updatedBy: sam }),
  ]),
);
/** The same with another artboard, made at eleven. */
const added = (by: typeof sam | typeof claude): TreeState =>
  applyEvent(tree, event({ seq: "11", nodeId: "a2", kind: "create", name: "story.html", parentId: "d-a", rootId: "m", path: "/Marketing/Launch post/artboards/story.html", at: day("11:00"), by } as never));
const looks = (over: Partial<Looks>): Looks => ({ since: null, left: {}, ...over });

describe("what is new in the designs", () => {
  it("is what somebody else made since the design was left", () => {
    const seen = looks({ left: { d: newestMade(tree, "d") } });
    expect(isNewDesign(tree, "d", seen, ME, at("12:00"))).toBe(false);
    const more = added(sam);
    expect(isNewDesign(more, "d", seen, ME, at("12:00"))).toBe(true);
    // The artboard itself, and not the one that was there.
    expect(["a1", "a2"].map((id) => isNewTo(ME, more.nodes.get(id)!, lookedAt(seen, "d"), at("12:00")))).toEqual([false, true]);
  });

  it("is what an agent made for the person too, but not what they made themselves", () => {
    const seen = looks({ left: { d: newestMade(tree, "d") } });
    expect(isNewDesign(added(claude), "d", seen, ME, at("12:00"))).toBe(true);
    expect(isNewDesign(added({ ...sam, userId: ME, name: "Alex Morgan" }), "d", seen, ME, at("12:00"))).toBe(false);
  });

  it("is a whole design nobody opened here, when it was made after this device first listed them", () => {
    expect(isNewDesign(tree, "d", looks({ since: at("08:30") }), ME, at("12:00"))).toBe(true);
    expect(isNewDesign(tree, "d", looks({ since: at("09:30") }), ME, at("12:00"))).toBe(false);
    // Leaving it says more than the list does.
    expect(isNewDesign(tree, "d", looks({ since: at("08:30"), left: { d: at("09:01") } }), ME, at("12:00"))).toBe(false);
  });

  it("is nothing on a device that never looked, and nothing whose making isn't known", () => {
    expect(isNewDesign(tree, "d", looks({}), ME, at("12:00"))).toBe(false);
    expect(isNewDesign(tree, "gone", looks({ since: 0 }), ME, at("12:00"))).toBe(false);
    expect(isNewTo(ME, { updatedBy: sam }, 0, at("12:00"))).toBe(false);
  });

  it("isn't new forever", () => {
    const later = Date.parse("2026-12-25T09:02:00.000Z");
    expect(isNewDesign(tree, "d", looks({ since: 0 }), ME, at("12:00"))).toBe(true);
    expect(isNewDesign(tree, "d", looks({ since: 0 }), ME, later)).toBe(false);
  });
});

describe("what this device remembers", () => {
  const KEY = "otterflo.designs.seen.test";
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("starts where the first list was, once, and keeps when each design was left", () => {
    const store = createLookStore(KEY);
    expect(lookedAt(store.get(), "d")).toBeNull();
    store.begin(100);
    store.begin(200);
    store.leave("d", 150);
    // Another page on this device.
    const again = createLookStore(KEY).get();
    expect(again.since).toBe(100);
    expect([lookedAt(again, "d"), lookedAt(again, "e")]).toEqual([150, 100]);
  });

  it("tells whoever listens, and only when something changed", () => {
    const store = createLookStore(KEY);
    let told = 0;
    const stop = store.subscribe(() => (told += 1));
    store.leave("d", 150);
    store.leave("d", 150);
    expect(told).toBe(1);
    stop();
    store.leave("d", 160);
    expect(told).toBe(1);
  });

  it("forgets the designs left longest ago, not the one just left", () => {
    const store = createLookStore(KEY);
    for (let index = 0; index < 450; index += 1) store.leave(`d${index}`, index + 1);
    store.leave("d60", 999);
    const { left } = store.get();
    expect(Object.keys(left)).toHaveLength(400);
    expect([left.d0, left.d60, left.d449]).toEqual([undefined, 999, 450]);
  });

  it("starts over when what was kept can't be read", () => {
    localStorage.setItem(KEY, JSON.stringify({ since: "yesterday", left: [] }));
    expect(createLookStore(KEY).get()).toEqual({ since: null, left: {} });
  });
});
