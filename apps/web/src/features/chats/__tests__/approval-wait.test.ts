import { describe, expect, it } from "vitest";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import { waitLine } from "../approval-text";

/*
 * How long an open card says it waits, in the Inbox and on the card's own page. An agent waits
 * some minutes for an answer. A write to an app account outlasts that by a day.
 */

const at = (day: number, hours: number, minutes: number) => new Date(2026, 10, day, hours, minutes);
const now = at(27, 8, 51).getTime();
const card = (ends: Date | null, more: object = {}) => ({ tool: "write_file", expiresAt: ends?.toISOString() ?? null, plugin: null, ...more });
const write = (ends: Date, more: object = {}) => card(ends, { tool: "run_plugin_api", plugin: { ...EMAIL_CARD, ...more } });

describe("how long a card waits", () => {
  it("counts down to when the agent carries on without an answer", () => {
    expect(waitLine(card(at(27, 8, 55)), "Claude Code", now)).toBe("Claude Code waits 4 more minutes, then carries on without it");
    expect(waitLine(card(new Date(now + 20_000)), "Claude Code", now)).toBe("Claude Code waits 1 more minute, then carries on without it");
    expect(waitLine(card(null), "Claude Code", now)).toBe("Claude Code waits until you answer");
  });

  it("says until when a write to an app account waits, which its agent doesn't", () => {
    expect(waitLine(write(at(28, 8, 51)), "Claude Code", now)).toBe("Waits until tomorrow, 8:51 AM");
    // The next morning, and for a clock that is a day behind.
    expect(waitLine(write(at(28, 8, 51)), "Claude Code", at(28, 0, 5).getTime())).toBe("Waits until 8:51 AM");
    expect(waitLine(write(at(28, 20, 5)), "Claude Code", at(26, 23, 0).getTime())).toBe("Waits until Nov 28, 8:05 PM");
    // The hold's end changes nothing in it.
    expect(waitLine(write(at(28, 8, 51), { waiting: true }), "Claude Code", now)).toBe("Waits until tomorrow, 8:51 AM");
  });

  it("counts down for a write too big to keep, which ends when its agent carries on", () => {
    expect(waitLine(write(at(27, 8, 55), { tooBig: true }), "Claude Code", now)).toBe("Claude Code waits 4 more minutes, then carries on without it");
  });

  it("says so when the time is over", () => {
    expect(waitLine(card(at(27, 8, 50)), "Claude Code", now)).toBe("Nobody answered in time");
    expect(waitLine(write(at(27, 8, 50)), "Claude Code", now)).toBe("Nobody answered in time");
  });
});
