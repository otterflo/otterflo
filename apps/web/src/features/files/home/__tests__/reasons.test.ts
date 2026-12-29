import { describe, expect, it } from "vitest";
import { agoText, reasonText } from "../reasons";

// Local times, as people read them.
const NOW = new Date(2026, 11, 6, 15, 0);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };

describe("reasonText", () => {
  const context = { since: ago(24 * 60), now: NOW };

  it("says why each card is in Jump back in", () => {
    expect(reasonText({ reason: "edited", at: ago(120), by: null }, context)).toBe("You edited 2h ago");
    expect(reasonText({ reason: "commented", at: ago(30), by: SAM }, context)).toBe("Sam Taylor commented");
    expect(reasonText({ reason: "shared", at: ago(300), by: { name: "Casey Reed" } }, context)).toBe("Shared with you");
    expect(reasonText({ reason: "recent", at: ago(180), by: SAM }, context)).toBe("Sam Taylor edited 3h ago");
    expect(reasonText({ reason: "recent", at: ago(5), by: { ...SAM, agent: CLAUDE } }, context)).toBe("Claude Code edited 5 min ago");
  });

  it("says an agent changed it while the person was away only when that came after their last visit", () => {
    const card = { reason: "agent_changed" as const, at: ago(60), by: { ...SAM, agent: CLAUDE } };
    expect(reasonText(card, context)).toBe("Claude Code changed it while you were away");
    expect(reasonText(card, { since: ago(10), now: NOW })).toBe("Claude Code changed it");
    expect(reasonText(card, { since: null, now: NOW })).toBe("Claude Code changed it");
  });
});

describe("agoText", () => {
  it("says how long ago in a sentence", () => {
    expect(agoText(ago(0.5), NOW)).toBe("just now");
    expect(agoText(ago(12), NOW)).toBe("12 min ago");
    expect(agoText(ago(180), NOW)).toBe("3h ago");
    expect(agoText(new Date(2026, 11, 5, 18, 40).toISOString(), NOW)).toBe("yesterday");
    expect(agoText(new Date(2026, 11, 2, 9, 0).toISOString(), NOW)).toBe("on Wednesday");
    expect(agoText(new Date(2026, 10, 3, 9, 0).toISOString(), NOW)).toBe("on Nov 3");
  });
});
