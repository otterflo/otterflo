import { describe, expect, it } from "vitest";
import { retryDelay } from "../editor-panel";

describe("autosave's timing", () => {
  it("saves a moment after the last change, then backs off after failures up to 30 seconds", () => {
    expect(retryDelay(0)).toBe(800);
    expect(retryDelay(1)).toBe(2000);
    expect(retryDelay(2)).toBe(4000);
    expect(retryDelay(3)).toBe(8000);
    expect(retryDelay(10)).toBe(30_000);
  });
});
