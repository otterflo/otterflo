import { describe, expect, it } from "vitest";
import { atEnd } from "../follow-end";

/*
 * A task's activity sits at the end of its page, under the description: the page follows new
 * activity there only while the person has scrolled down to it.
 */

describe("following a task's activity at the end of its page", () => {
  it("follows once the person scrolled down to the end", () => {
    expect(atEnd({ scrollTop: 600, clientHeight: 400, scrollHeight: 1000 })).toBe(true);
    // A few lines above the end still count.
    expect(atEnd({ scrollTop: 570, clientHeight: 400, scrollHeight: 1000 })).toBe(true);
  });

  it("stays put anywhere else", () => {
    // Reading the description, further up.
    expect(atEnd({ scrollTop: 200, clientHeight: 400, scrollHeight: 1000 })).toBe(false);
    expect(atEnd({ scrollTop: 560, clientHeight: 400, scrollHeight: 1000 })).toBe(false);
    // Still at the top, even when everything fits: activity that loads late never moves the title away.
    expect(atEnd({ scrollTop: 0, clientHeight: 400, scrollHeight: 1000 })).toBe(false);
    expect(atEnd({ scrollTop: 0, clientHeight: 800, scrollHeight: 800 })).toBe(false);
  });
});
