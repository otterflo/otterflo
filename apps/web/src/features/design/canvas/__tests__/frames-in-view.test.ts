import { describe, expect, it } from "vitest";
import { frameLookedAt, framesInView, viewAt, viewOnOpen, type PlacedFrame } from "../frames-in-view";
import { rectToScreen, type Viewport } from "../geometry";

const frame = (id: string, x: number, y: number, width: number, height: number): PlacedFrame => ({ id, rect: { x, y, width, height } });
/** Four phone screens side by side. */
const phones = [0, 440, 880, 1320].map((x, index) => frame(`phone${index + 1}`, x, 0, 360, 720));
/** Beside a chat, above the strip. */
const room = { width: 700, height: 716 };

/** Which of them show whole. */
const whole = (frames: readonly PlacedFrame[], view: Viewport) =>
  frames.flatMap(({ id, rect }) => {
    const box = rectToScreen(view, rect);
    return box.x >= 0 && box.y >= 0 && box.x + box.width <= room.width && box.y + box.height <= room.height ? [id] : [];
  });

describe("what is in view", () => {
  it("is every artboard that shows at least half, in the design's order", () => {
    expect(framesInView(phones, { x: 0, y: 0, zoom: 0.5 }, room)).toEqual(["phone1", "phone2", "phone3"]);
    // Half of the first one is out at the left, and a little more than half of the fourth at the right.
    expect(framesInView(phones, { x: -90, y: 0, zoom: 0.5 }, room)).toEqual(["phone1", "phone2", "phone3", "phone4"]);
    expect(framesInView(phones, { x: -91, y: 0, zoom: 0.5 }, room)).toEqual(["phone2", "phone3", "phone4"]);
    expect(framesInView([...phones].reverse(), { x: 0, y: 0, zoom: 0.5 }, room)).toEqual(["phone3", "phone2", "phone1"]);
  });

  it("counts one that is larger than the canvas while it fills half of it", () => {
    const page = [frame("page", 0, 0, 1440, 6000), frame("next", 1560, 0, 1440, 6000)];
    expect(framesInView(page, { x: 0, y: -2000, zoom: 1 }, room)).toEqual(["page"]);
    expect(framesInView(page, { x: -1090, y: -2000, zoom: 1 }, room)).toEqual(["page"]);
    expect(framesInView(page, { x: -1091, y: -2000, zoom: 1 }, room)).toEqual([]);
  });

  it("doesn't count what lies under the strip, or far away", () => {
    expect(framesInView(phones, { x: 0, y: 717, zoom: 0.5 }, room)).toEqual([]);
    expect(framesInView(phones, { x: 0, y: 537, zoom: 0.5 }, room)).toEqual([]);
    expect(framesInView(phones, { x: 0, y: 536, zoom: 0.5 }, room)).toHaveLength(3);
    expect(framesInView(phones, { x: -5000, y: 0, zoom: 1 }, room)).toEqual([]);
  });

  it("knows the one somebody looks at: the one with most of the screen", () => {
    expect(frameLookedAt(phones, { x: -760, y: 0, zoom: 1 }, room)).toBe("phone3");
    expect(frameLookedAt(phones, { x: -450, y: 0, zoom: 1 }, room)).toBe("phone2");
    // The same of both: the one on the left.
    expect(frameLookedAt(phones, viewOnOpen(phones, room, "phone4"), room)).toBe("phone3");
    expect(frameLookedAt(phones, { x: -5000, y: 0, zoom: 1 }, room)).toBeNull();
  });
});

describe("what a design shows when it opens", () => {
  it("is all of it while that can be read, and never larger than it is", () => {
    const post = [frame("post", 0, 0, 408, 408)];
    expect(viewOnOpen(post, room, null)).toEqual({ zoom: 1, x: 146, y: 154 });
    const two = phones.slice(0, 2);
    const view = viewOnOpen(two, room, "phone2");
    expect(view.zoom).toBeCloseTo(0.72);
    expect(whole(two, view)).toEqual(["phone1", "phone2"]);
  });

  it("is the artboard asked for, as large as it fits, with the ones beside it that fit too", () => {
    const view = viewOnOpen(phones, room, "phone4");
    expect(view.zoom).toBeCloseTo(592 / 720);
    expect(whole(phones, view)).toEqual(["phone3", "phone4"]);
    expect(framesInView(phones, view, room)).toEqual(["phone3", "phone4"]);
    expect(whole(phones, viewOnOpen(phones, room, "phone1"))).toEqual(["phone1", "phone2"]);
  });

  it("starts at the first artboard when the one asked for isn't there", () => {
    expect(viewOnOpen(phones, room, "gone")).toEqual(viewOnOpen(phones, room, "phone1"));
    expect(viewOnOpen(phones, room, null)).toEqual(viewOnOpen(phones, room, "phone1"));
  });

  it("shows one that is alone whole, however small that makes it", () => {
    const page = [frame("page", 40, 80, 1440, 6000)];
    expect(whole(page, viewOnOpen(page, room, "page"))).toEqual(["page"]);
  });

  it("puts the artboard in the middle when nothing fits beside it", () => {
    const wide = [frame("one", 0, 0, 1600, 900), frame("two", 1720, 0, 1600, 900)];
    const view = viewOnOpen(wide, room, "two");
    const box = rectToScreen(view, wide[1]!.rect);
    expect(box.x + box.width / 2).toBeCloseTo(350);
    expect(box.y + box.height / 2).toBeCloseTo(358);
    expect(whole(wide, view)).toEqual(["two"]);
  });

  it("has an answer for a design without artboards and a canvas without a size", () => {
    expect(viewOnOpen([], room, null).zoom).toBe(1);
    expect(viewOnOpen(phones, { width: 0, height: 0 }, "phone2").zoom).toBeGreaterThan(0);
  });
});

describe("where a click on a small artboard goes", () => {
  const opened = viewOnOpen(phones, room, "phone4");

  it("stays when that artboard shows whole already", () => {
    expect(viewAt(phones, room, "phone3", opened)).toBe(opened);
  });

  it("goes there at the same zoom, with the one beside it that fits", () => {
    const view = viewAt(phones, room, "phone1", opened);
    expect(view.zoom).toBe(opened.zoom);
    expect(whole(phones, view)).toEqual(["phone1", "phone2"]);
    // A small one stays as close as the person had it.
    const icon = [frame("icon", 0, 0, 120, 120), frame("far", 5000, 0, 120, 120)];
    expect(viewAt(icon, room, "far", { x: 0, y: 0, zoom: 3 }).zoom).toBe(3);
  });

  it("goes closer when it couldn't be read, and further away when it wouldn't fit", () => {
    expect(viewAt(phones, room, "phone2", { x: 0, y: 0, zoom: 0.2 }).zoom).toBeCloseTo(592 / 720);
    expect(viewAt(phones, room, "phone2", { x: -9000, y: 0, zoom: 4 }).zoom).toBeCloseTo(592 / 720);
    // One so large that it is never readable whole: whole is what it gets.
    const poster = [frame("poster", 0, 0, 4000, 4000), frame("other", 4200, 0, 4000, 4000)];
    const view = viewAt(poster, room, "other", { x: 0, y: 0, zoom: 0.02 });
    expect(whole(poster, view)).toEqual(["other"]);
    expect(viewAt(poster, room, "other", view)).toBe(view);
  });

  it("stays for one that isn't there any more", () => {
    expect(viewAt(phones, room, "gone", opened)).toBe(opened);
  });
});
