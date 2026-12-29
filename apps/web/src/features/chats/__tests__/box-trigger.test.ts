import { describe, expect, it } from "vitest";
import { menuPlace } from "../box-trigger";

/* Which way the message box's menus open, and how high they may be (../box-trigger.tsx). */

/** A button of the box's row, 32 high, whose top is at `top`. */
const at = (top: number) => ({ top, bottom: top + 32 });

describe("the menus of the message box", () => {
  it("open over the row at the bottom of a chat, and under it at the top of Home", () => {
    expect(menuPlace(at(840), 900)).toEqual({ side: "top", maxHeight: 480 });
    expect(menuPlace(at(205), 900)).toEqual({ side: "bottom", maxHeight: 480 });
  });

  it("open over the row wherever the longest one fits there, though there is more room under it", () => {
    expect(menuPlace(at(500), 1400)).toEqual({ side: "top", maxHeight: 480 });
  });

  it("go the same way, long or short", () => {
    for (const top of [40, 205, 300, 480, 700]) expect(menuPlace(at(top), 900, 200).side).toBe(menuPlace(at(top), 900).side);
  });

  it("are only as high as the room there, in a low window", () => {
    expect(menuPlace(at(280), 360)).toEqual({ side: "top", maxHeight: 268 });
    expect(menuPlace(at(100), 360)).toEqual({ side: "bottom", maxHeight: 216 });
    expect(menuPlace(at(280), 360, 200).maxHeight).toBe(200);
  });
});
