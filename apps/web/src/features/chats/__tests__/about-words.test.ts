import { afterEach, describe, expect, it, vi } from "vitest";
import type { MessageAboutPart } from "@/lib/api/types";
import { aboutItem, aboutThing, partWords, type AboutThing } from "../about-words";
import { filesOf } from "../message-files";
import { onPointAgain, pointAgain } from "../point-again";

/*
 * What a message was about: the words over it, what a click opens, and the page that points at the
 * part again. For a reader who can't open the thing, nothing at all.
 */

const part = (kind: string, label: string): MessageAboutPart => ({ kind, label });
const thing = (change: Partial<AboutThing>): AboutThing => ({ kind: "node", id: "n1", name: "roadmap.md", nodeId: null, parts: [], ...change });

describe("the words", () => {
  it("name the one part, or count them", () => {
    expect(partWords([])).toBe("");
    expect(partWords([part("line", "The last line")])).toBe("The last line");
    expect(partWords([part("layer", "Button"), part("layer", "Title"), part("layer", "Note")])).toBe("3 layers");
    expect(partWords([part("layer", "Button"), part("artboard", "Invite")])).toBe("2 parts");
    expect(partWords([part("my-own-word", "One"), part("my-own-word", "Two")])).toBe("2 parts");
  });

  it("are for those who may know", () => {
    expect(aboutThing({ hidden: true })).toBeNull();
    expect(aboutThing(null)).toBeNull();
    expect(aboutThing(undefined)).toBeNull();
    expect(aboutThing(thing({}))?.name).toBe("roadmap.md");
  });
});

describe("the files on a message", () => {
  const files = [{ nodeId: "n1" }, { nodeId: "n2" }, { hidden: true as const, name: "Finance" }];

  it("leave out the one it was about, which is said already", () => {
    expect(filesOf({ attachments: files, about: thing({ nodeId: "n1" }) })).toEqual([files[1], files[2]]);
    expect(filesOf({ attachments: files, about: null })).toEqual(files);
    // A thing without a file, or one the reader can't open, takes nothing away.
    expect(filesOf({ attachments: files, about: thing({ kind: "routine", nodeId: null }) })).toEqual(files);
    expect(filesOf({ attachments: files, about: { hidden: true } })).toEqual(files);
  });
});

describe("what a click opens", () => {
  it("is the thing, by the id its own kind has", () => {
    expect(aboutItem(thing({}))).toEqual({ kind: "node", node: { id: "n1", name: "roadmap.md" } });
    expect(aboutItem(thing({ kind: "task", id: "MKT-12", name: "Offer", nodeId: "f1" }))).toEqual({ kind: "task", id: "MKT-12", title: "Offer", file: { id: "f1", name: "Offer" } });
    expect(aboutItem(thing({ kind: "table", id: "s1/public.orders", name: "orders" }))).toEqual({ kind: "table", source: { id: "s1" }, tableId: "public.orders" });
    expect(aboutItem(thing({ kind: "pull", id: "m1/214", name: "Faster list" }))).toEqual({ kind: "pull", mountId: "m1", number: 214 });
    expect(aboutItem(thing({ kind: "guide", id: "workspace", name: "Guide" }))).toEqual({ kind: "guide", teamId: null });
    expect(aboutItem(thing({ kind: "guide", id: "t1", name: "Guide for Sales" }))).toEqual({ kind: "guide", teamId: "t1" });
  });

  it("is nothing for what has no page, and for an id that doesn't read", () => {
    expect(aboutItem(thing({ kind: "branch", id: "b1" }))).toBeNull();
    expect(aboutItem(thing({ kind: "approval", id: "a1" }))).toBeNull();
    expect(aboutItem(thing({ kind: "pull", id: "m1" }))).toBeNull();
    expect(aboutItem(thing({ kind: "table", id: "s1" }))).toBeNull();
  });
});

describe("pointing at the part again", () => {
  const parts = [part("line", "The last line")];
  const stops: Array<() => void> = [];
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
    pointAgain({ kind: "node", id: "none", parts: [] });
  });

  it("is done by the page of that thing, and by no other", () => {
    const mine = vi.fn();
    const other = vi.fn();
    stops.push(onPointAgain("node", "n1", mine), onPointAgain("node", "n2", other));
    pointAgain({ kind: "node", id: "n1", parts });
    expect(mine).toHaveBeenCalledWith(parts);
    expect(other).not.toHaveBeenCalled();
    // The whole thing has nothing to point at: it only opens.
    pointAgain({ kind: "node", id: "n1", parts: [] });
    expect(mine).toHaveBeenCalledTimes(1);
  });

  it("waits a little for a page that is on its way, once", () => {
    pointAgain({ kind: "node", id: "n1", parts }, 1_000);
    const late = vi.fn();
    stops.push(onPointAgain("node", "n1", late, 60_000));
    expect(late).not.toHaveBeenCalled();

    pointAgain({ kind: "node", id: "n3", parts }, 1_000);
    const soon = vi.fn();
    stops.push(onPointAgain("node", "n3", soon, 2_000));
    expect(soon).toHaveBeenCalledWith(parts);
    const again = vi.fn();
    stops.push(onPointAgain("node", "n3", again, 3_000));
    expect(again).not.toHaveBeenCalled();
  });
});
