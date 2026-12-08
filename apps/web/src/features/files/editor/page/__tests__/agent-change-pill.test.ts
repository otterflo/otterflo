import { describe, expect, it } from "vitest";
import { pillChange, pillMeta, pillPlace } from "../agent-change-pill";

const review = (createdAt: string | null) =>
  ({
    changes: {
      agent: { id: "otterflo", name: "Otterflo" },
      versions: createdAt ? [{ createdAt }] : [],
    },
  }) as never;

describe("the Keep / Rewind pill", () => {
  it("follows the pointer first, then the caret", () => {
    expect(pillChange("hovered", "caret")).toBe("hovered");
    expect(pillChange(null, "caret")).toBe("caret");
    expect(pillChange(null, null)).toBeNull();
  });

  it("sits 6px under the change, at its left edge, in the page's coordinates", () => {
    expect(pillPlace({ left: 172.4, bottom: 340 }, { left: 100, top: 20 })).toEqual({ top: 326, left: 72 });
  });

  it("names the agent and when it changed the file", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    expect(pillMeta(review("2026-12-08T11:59:50Z"), now)).toBe("Otterflo · just now");
    expect(pillMeta(review("2026-12-08T11:56:00Z"), now)).toBe("Otterflo · 4 min ago");
    expect(pillMeta(review(null), now)).toBe("Otterflo");
  });
});
