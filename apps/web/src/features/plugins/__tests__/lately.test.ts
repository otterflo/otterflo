import { describe, expect, it } from "vitest";
import { barHeights, latelyLine, latelyOutcome, latelyPlace, wherePart, whoPart } from "../lately";
import { LATELY, ME } from "./fixtures";

const NOW = new Date("2026-11-28T12:00:00Z");

describe("Lately's words (contracts/plugins.md, \"Activity\")", () => {
  it("says how each item went: working, waiting, said yes, ran on its own, off", () => {
    expect(latelyOutcome(LATELY[0]!, ME.id)).toEqual({ text: "Sam Taylor said yes", tone: "success" });
    expect(latelyOutcome(LATELY[1]!, ME.id)).toEqual({ text: "Ran", tone: "muted" });
    expect(latelyOutcome({ ...LATELY[1]!, effect: "change" }, ME.id).text).toBe("Ran on its own");
    expect(latelyOutcome({ ...LATELY[1]!, live: true }, ME.id)).toEqual({ text: "Working", tone: "working" });
    expect(latelyOutcome({ ...LATELY[0]!, outcome: "waiting", waitingFor: { userId: ME.id, name: ME.name } }, ME.id)).toEqual({ text: "Waiting for you", tone: "waiting" });
    expect(latelyOutcome({ ...LATELY[0]!, outcome: "waiting", waitingFor: { userId: "u-dana", name: "Dana Brooks" } }, ME.id).text).toBe("Waiting for Dana");
    expect(latelyOutcome({ ...LATELY[0]!, outcome: "refused", decidedBy: null }, ME.id)).toEqual({ text: "Off · didn’t run", tone: "off" });
    expect(latelyOutcome({ ...LATELY[0]!, outcome: "denied" }, ME.id).text).toBe("Sam Taylor said no");
  });

  it("doesn't claim that a change wasn't made when only its answer may be missing", () => {
    expect(latelyOutcome({ ...LATELY[0]!, outcome: "failed", effect: "change" }, ME.id)).toEqual({ text: "Failed or no answer", tone: "destructive" });
    expect(latelyOutcome({ ...LATELY[1]!, outcome: "failed", effect: "read" }, ME.id).text).toBe("Failed");
  });

  it("says who did it where: the ability, the agent for its person, the place", () => {
    expect(latelyPlace(LATELY[0]!, ME.id)).toBe("Send email and replies · Claude Code for Sam Taylor · task SUP-41");
    expect(latelyPlace(LATELY[1]!, ME.id)).toBe("Read email and attachments · Routine · Sort the support inbox");
    expect(latelyPlace({ ...LATELY[0]!, person: { userId: ME.id, name: ME.name }, where: { kind: "chat", chatId: "c1", title: "Launch notes" } }, ME.id)).toBe(
      "Send email and replies · Claude Code for you · Launch notes",
    );
    expect(wherePart({ kind: "task", taskId: "HRTH-3", title: "Creator gift boxes" })).toBe("HRTH-3 Creator gift boxes");
    expect(wherePart({ kind: "chat", chatId: "c1" })).toBe("a chat");
    expect(whoPart({ agent: null, person: { userId: ME.id, name: ME.name } }, ME.id)).toBe("You");
  });

  it("puts a plugin's newest item in one line for its row on the home", () => {
    expect(latelyLine({ latest: LATELY[0]!, live: false }, ME.id, NOW)).toEqual({ text: "Sent a reply to riley@globex.example · Claude Code · 4 min ago", tone: "muted" });
    expect(latelyLine({ latest: LATELY[0]!, live: true }, ME.id, NOW)).toEqual({ text: "Claude Code is using it", tone: "working" });
    expect(latelyLine({ latest: { ...LATELY[0]!, outcome: "waiting", waitingFor: { userId: ME.id, name: ME.name } }, live: true }, ME.id, NOW)).toEqual({
      text: "Waiting for you · Sent a reply to riley@globex.example",
      tone: "waiting",
    });
    expect(latelyLine({ latest: { ...LATELY[0]!, outcome: "refused" }, live: false }, ME.id, NOW)).toEqual({ text: "Sent a reply to riley@globex.example · Claude Code · Off · didn’t run", tone: "off" });
    expect(latelyLine({ latest: null, live: false }, ME.id, NOW)).toBeNull();
    expect(latelyLine(undefined, ME.id, NOW)).toBeNull();
  });

  it("draws a week's bars against its busiest day", () => {
    expect(barHeights([0, 2, 4, 1])).toEqual([0, 0.5, 1, 0.25]);
    expect(barHeights([0, 0, 40, 1])[3]).toBe(0.18);
    expect(barHeights([0, 0])).toEqual([0, 0]);
  });
});
