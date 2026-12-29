import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deletesRemotely, saveLater } from "../context";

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

describe("saving what is typed in a draft", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("waits until the typing stops, each draft by itself", async () => {
    const saved: string[] = [];
    const later = saveLater(1_000, async (id) => void saved.push(id));
    later.again("a");
    await vi.advanceTimersByTimeAsync(600);
    later.again("a");
    later.again("b");
    await vi.advanceTimersByTimeAsync(999);
    expect(saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(saved).toEqual(["a", "b"]);
  });

  it("saves at once what still waits, once, and never what was discarded", async () => {
    const saved: string[] = [];
    const later = saveLater(1_000, async (id) => void saved.push(id));
    later.again("a");
    later.again("b");
    later.drop("b");
    await later.now();
    expect(saved).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(5_000);
    await later.now();
    expect(saved).toEqual(["a"]);
  });
});
