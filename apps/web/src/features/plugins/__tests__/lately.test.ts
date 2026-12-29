import { describe, expect, it } from "vitest";
import { barHeights, wherePart, whoPart } from "../lately";
import { LATELY, ME } from "./fixtures";

describe("Lately's words", () => {
  it("says who did it, for whom, and where", () => {
    expect(whoPart(LATELY[0]!, ME.id)).toBe("Claude Code for Sam Taylor");
    expect(whoPart({ ...LATELY[0]!, person: { userId: ME.id, name: ME.name } }, ME.id)).toBe("Claude Code for you");
    expect(whoPart({ agent: null, person: { userId: ME.id, name: ME.name } }, ME.id)).toBe("You");
    expect(wherePart({ kind: "task", taskId: "HRTH-3", title: "Creator gift boxes" })).toBe("HRTH-3 Creator gift boxes");
    expect(wherePart({ kind: "chat", chatId: "c1" })).toBe("a chat");
    expect(wherePart({ kind: "routine", routineId: "r", name: "Sort the support inbox" })).toBe("Routine · Sort the support inbox");
  });

  it("draws a week's bars against its busiest day", () => {
    expect(barHeights([0, 2, 4, 1])).toEqual([0, 0.5, 1, 0.25]);
    expect(barHeights([0, 0, 40, 1])[3]).toBe(0.18);
    expect(barHeights([0, 0])).toEqual([0, 0]);
  });
});
