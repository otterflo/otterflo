import { describe, expect, it, vi } from "vitest";
import { feedbackInput, feedbackVersion, MESSAGE_MAX_CHARS, withAttachment } from "../api";
import { captureErrors, describe as describeError, NOTE_MAX_CHARS, RecentErrors, scrubbed } from "../console-note";
import { base64Of, fitSize, isScreenshotType } from "../screenshot";

describe("what the feedback form sends", () => {
  it("is the path without its query or fragment, and only what the person attached", () => {
    expect(
      feedbackInput({ kind: "bug", message: "  It broke.  ", workspaceId: "w1", pathname: "/w/acme/chats/3f1c", version: "0.20.0", screenshot: null, note: null }),
    ).toEqual({ kind: "bug", message: "It broke.", workspaceId: "w1", page: "/w/acme/chats/3f1c", appVersion: "0.20.0", screenshot: null, consoleNote: null });
    const input = feedbackInput({
      kind: "support",
      message: "Help",
      workspaceId: null,
      pathname: "/w/acme?token=secret#x",
      version: "",
      screenshot: { mediaType: "image/png", data: "iVBOR" },
      note: "   ",
    });
    expect(input).toMatchObject({ page: "/w/acme", appVersion: null, screenshot: { mediaType: "image/png", data: "iVBOR" }, consoleNote: null });
  });

  it("names the version, or a development build", () => {
    expect(feedbackVersion("0.20.0", false)).toBe("0.20.0");
    expect(feedbackVersion("0.20.0", true)).toBe("Development build");
    expect(feedbackVersion("0.0.0", false)).toBe("Development build");
  });
});

describe("the tab's recent errors", () => {
  it("keeps the last 20, oldest first, with their time, and never a query string or a token", () => {
    const log = new RecentErrors(() => Date.parse("2026-12-06T18:00:01Z"));
    for (let i = 1; i <= 25; i++) log.add(`Error ${i}`);
    expect(log.count).toBe(20);
    expect(log.note().split("\n")[0]).toBe("[18:00:01] Error 6");
    expect(scrubbed("GET https://api.otterflo.com/v1/x?code=123 failed, Bearer ofk_abcdefghijklmnop")).toBe("GET https://api.otterflo.com/v1/x?… failed, Bearer …");
  });

  it("keeps the newest when the note would be too long", () => {
    const log = new RecentErrors(() => 0);
    for (let i = 0; i < 20; i++) log.add(`${i} ${"x".repeat(1100)}`);
    const note = log.note();
    expect(note.length).toBeLessThanOrEqual(NOTE_MAX_CHARS);
    expect(note).toContain("19 x");
    expect(note).not.toContain("[00:00:00] 0 x");
  });

  it("hears uncaught errors, rejections and console.error, and lets go again", () => {
    const listeners = new Map<string, (event: Event) => void>();
    const target = { addEventListener: (type: string, fn: (event: Event) => void) => listeners.set(type, fn), removeEventListener: (type: string) => listeners.delete(type) };
    const output = { error: vi.fn() };
    const original = output.error;
    const log = new RecentErrors();
    const stop = captureErrors(target, output, log);
    listeners.get("error")!({ error: new TypeError("boom") } as unknown as Event);
    listeners.get("unhandledrejection")!({ reason: "nope" } as unknown as Event);
    output.error("Request failed", { status: 500 });
    expect(original).toHaveBeenCalledWith("Request failed", { status: 500 });
    expect(log.note()).toMatch(/TypeError: boom[\s\S]*Unhandled rejection: nope[\s\S]*Request failed \{"status":500\}/);
    stop();
    expect(listeners.size).toBe(0);
    expect(output.error).toBe(original);
    expect(describeError(new Error("x")).startsWith("Error: x")).toBe(true);
  });
});

describe("a screenshot", () => {
  it("is a PNG, JPEG or WebP, its longest side at most 2560", () => {
    expect(isScreenshotType("image/png")).toBe(true);
    expect(isScreenshotType("image/gif")).toBe(false);
    expect(fitSize(5120, 2880)).toEqual({ width: 2560, height: 1440 });
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(base64Of(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe("iVBORw==");
  });
});

describe("an answer sent along with a report", () => {
  it("follows the message under a line naming it, cut to fit the limit", () => {
    expect(withAttachment("  Wrong date.  ", null)).toBe("Wrong date.");
    expect(withAttachment("Wrong date.", { label: "The answer", text: "  The cutoff is **December 19**.  " })).toBe(
      "Wrong date.\n\n--- The answer ---\nThe cutoff is **December 19**.",
    );
    const long = withAttachment("Too long.", { label: "The answer", text: "a".repeat(9000) });
    expect(Array.from(long)).toHaveLength(MESSAGE_MAX_CHARS);
    expect(long.endsWith("a…")).toBe(true);
    // No room left after the person's own words: it doesn't go.
    expect(withAttachment("b".repeat(MESSAGE_MAX_CHARS), { label: "The answer", text: "Hi" })).toBe("b".repeat(MESSAGE_MAX_CHARS));
  });
});
