import { describe, expect, it } from "vitest";
import { deletesRemotely } from "../context";

describe("discarding a draft", () => {
  it("deletes a saved draft from the API on Cancel", () => {
    expect(deletesRemotely({ posted: false, saved: true, inFlight: false })).toBe(true);
    expect(deletesRemotely({ posted: false, saved: false, inFlight: false })).toBe(false);
  });

  it("leaves a posted comment's draft alone: posting dropped it in the API, and a second delete answers 404", () => {
    expect(deletesRemotely({ posted: true, saved: true, inFlight: false })).toBe(false);
  });

  it("still deletes when a save was on its way, since it may land after the post dropped the draft", () => {
    expect(deletesRemotely({ posted: true, saved: true, inFlight: true })).toBe(true);
    expect(deletesRemotely({ posted: false, saved: false, inFlight: true })).toBe(true);
  });
});
