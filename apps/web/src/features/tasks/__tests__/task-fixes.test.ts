import { describe, expect, it } from "vitest";
import { fixNote, markFixed, wasFixed } from "../task-fixes";

describe("fixes the page made", () => {
  it("remembers each fixed version with what came back", () => {
    markFixed("ws", "MKT-12", 7, "status back to In progress");
    markFixed("ws", "MKT-13", 2);
    markFixed("ws", null, 3);
    expect(wasFixed("ws", "MKT-12", 7)).toBe(true);
    expect(fixNote("ws", "MKT-12", 7)).toBe("status back to In progress");
    expect(wasFixed("ws", "MKT-13", 2)).toBe(true);
    expect(fixNote("ws", "MKT-13", 2)).toBeNull();
    expect(wasFixed("ws", "MKT-12", 6)).toBe(false);
    expect(wasFixed("other", "MKT-12", 7)).toBe(false);
    expect(wasFixed("ws", "MKT-12", undefined)).toBe(false);
  });
});
