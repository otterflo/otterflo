import { describe, expect, it } from "vitest";
import { firstInView, outOfSight, staysAtEnd, whoWrote, type Box } from "../scroll-place";

/** A history 2,000 high in a view of 600: `left` of it is under what shows. */
const view = (left: number) => ({ scrollHeight: 2_000, clientHeight: 600, scrollTop: 1_400 - left });

describe("staying at the end of a chat", () => {
  it("holds while more is written, and lets go at the first step up", () => {
    // It grew and nobody scrolled.
    expect(staysAtEnd(true, 0, view(180))).toBe(true);
    expect(staysAtEnd(true, 0.4, view(180))).toBe(true);
    expect(staysAtEnd(true, -3, view(3))).toBe(false);
    expect(staysAtEnd(true, -400, view(400))).toBe(false);
  });

  it("starts again once the person comes down to it", () => {
    expect(staysAtEnd(false, 40, view(300))).toBe(false);
    expect(staysAtEnd(false, 40, view(60))).toBe(true);
    expect(staysAtEnd(false, 40, view(0))).toBe(true);
    // Up again near the end is no way to the end.
    expect(staysAtEnd(false, -5, view(20))).toBe(false);
    // What stood under them went, so they are at the end without a step.
    expect(staysAtEnd(false, 0, view(0))).toBe(true);
    expect(staysAtEnd(false, 0, view(12))).toBe(false);
  });
});

interface Part extends Box {
  name: string;
  children: Part[];
}
const part = (name: string, top: number, bottom: number, children: Part[] = []): Part => ({ name, children, getBoundingClientRect: () => ({ top, bottom }) });

describe("the line someone reads", () => {
  const answer = part("answer", -300, 500, [part("line", 0, 34), part("first", -200, -20), part("second", -4, 60), part("third", 72, 160)]);
  const history = part("history", -900, 900, [part("earlier", -900, -400), part("empty", 10, 10), answer, part("next", 520, 900)]);

  it("is the first thing in view, down to one that is whole or has nothing in it", () => {
    expect(firstInView(history, 0, ({ name }) => name === "line").map(({ name }) => name)).toEqual(["answer", "second"]);
    expect(firstInView(history, 65, ({ name }) => name === "line").map(({ name }) => name)).toEqual(["answer", "third"]);
    expect(firstInView(history, 505, () => false).map(({ name }) => name)).toEqual(["next"]);
  });

  it("isn't what stays at the top as the rest scrolls, nor what goes once it is used", () => {
    expect(firstInView(history, 0, () => false).map(({ name }) => name)).toEqual(["answer", "line"]);
    expect(firstInView(history, 0, ({ name }) => name === "answer").map(({ name }) => name)).toEqual(["next"]);
  });

  it("is a message, also at the very top, where all of the history begins", () => {
    const all = part("all", 0, 900, [part("earlier", 20, 44), part("today", 60, 76), part("message", 92, 160)]);
    const isLine = ({ name }: Part) => name === "earlier" || name === "today";
    expect(firstInView(part("scrolled", 0, 900, [all]), 0, isLine).map(({ name }) => name)).toEqual(["message"]);
  });

  it("is nothing past the end", () => {
    expect(firstInView(history, 1_000, () => false)).toEqual([]);
  });
});

describe("a card out of sight", () => {
  const screen = { top: 100, bottom: 700 };

  it("is one of which hardly anything shows, over or under", () => {
    expect(outOfSight(screen, [{ top: -80, bottom: 110 }])).toEqual({ index: 0, side: "above" });
    expect(outOfSight(screen, [{ top: 690, bottom: 900 }])).toEqual({ index: 0, side: "below" });
    expect(outOfSight(screen, [{ top: 40, bottom: 160 }])).toBeNull();
    expect(outOfSight(screen, [{ top: 640, bottom: 900 }])).toBeNull();
    // One taller than the view shows as long as part of it does.
    expect(outOfSight(screen, [{ top: -500, bottom: 1_200 }])).toBeNull();
    expect(outOfSight(screen, [])).toBeNull();
  });

  it("is the first of them, past those that show", () => {
    expect(
      outOfSight(screen, [
        { top: 120, bottom: 300 },
        { top: 720, bottom: 900 },
        { top: 920, bottom: 990 },
      ]),
    ).toEqual({ index: 1, side: "below" });
  });
});

describe("whose message just came", () => {
  const first = { id: "m1", at: "2026-12-06T10:00:00.000Z", mine: true };
  const later = { id: "m2", at: "2026-12-06T10:05:00.000Z", mine: false };

  it("is the person's own, or somebody else's", () => {
    expect(whoWrote(first, later)).toBe("other");
    expect(whoWrote(first, { ...later, mine: true })).toBe("own");
  });

  it("is nobody's when the chat only loaded, or lost its last message", () => {
    expect(whoWrote(null, later)).toBeNull();
    expect(whoWrote(later, null)).toBeNull();
    expect(whoWrote(later, { ...later })).toBeNull();
    expect(whoWrote(later, first)).toBeNull();
  });
});
