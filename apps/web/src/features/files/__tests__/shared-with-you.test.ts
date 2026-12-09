import { describe, expect, it } from "vitest";
import { newestSharedAt } from "../shared-with-you";

/*
 * Shared with you is the side panel's `shared` section (contracts/side-panel.md): collapsed, it
 * shows the new dot when something was shared after the person last had it open.
 */

describe("Shared with you's newest item, for the new dot", () => {
  it("is when the newest item was shared", () => {
    expect(newestSharedAt([{ sharedAt: "2026-12-08T10:00:00.000Z" }, { sharedAt: "2026-12-08T12:30:00.000Z" }, { sharedAt: "2026-12-07T09:00:00.000Z" }])).toBe(
      Date.parse("2026-12-08T12:30:00.000Z"),
    );
  });

  it("is nothing with nothing shared, and skips times that don't read", () => {
    expect(newestSharedAt([])).toBeNull();
    expect(newestSharedAt([{ sharedAt: "soon" }])).toBeNull();
    expect(newestSharedAt([{ sharedAt: "soon" }, { sharedAt: "2026-12-08T10:00:00.000Z" }])).toBe(Date.parse("2026-12-08T10:00:00.000Z"));
  });
});
