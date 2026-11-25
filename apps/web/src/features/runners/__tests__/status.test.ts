import { describe, expect, it } from "vitest";
import {
  activeRunsText,
  agoText,
  countText,
  minutesText,
  presenceOf,
  providerChip,
  providerLabel,
  runnerNameProblem,
  runsSummary,
  statusLine,
  statusWord,
  tokenPreview,
  versionText,
} from "../status";

const NOW = new Date("2026-11-25T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe("a runner's presence and status line", () => {
  it("is never connected without a last seen time", () => {
    expect(presenceOf({ status: "offline", lastSeenAt: null })).toBe("never");
    expect(statusLine({ status: "offline", lastSeenAt: null }, NOW)).toBe("Never connected");
    expect(statusWord("never")).toBe("Never connected");
  });

  it("is online or offline once it has connected", () => {
    expect(presenceOf({ status: "online", lastSeenAt: ago(5_000) })).toBe("online");
    expect(statusLine({ status: "online", lastSeenAt: ago(5_000) }, NOW)).toBe("Online");
    expect(statusLine({ status: "offline", lastSeenAt: ago(12 * 60_000) }, NOW)).toBe("Offline · last seen 12 min ago");
    expect(statusWord("offline")).toBe("Offline");
  });
});

describe("times", () => {
  it("says how long ago", () => {
    expect(agoText(ago(8_000), NOW)).toBe("8 seconds ago");
    expect(agoText(ago(400), NOW)).toBe("1 second ago");
    expect(agoText(ago(12 * 60_000), NOW)).toBe("12 min ago");
    expect(agoText(ago(3 * 3_600_000), NOW)).toBe("3 h ago");
    expect(agoText(ago(26 * 3_600_000), NOW)).toBe("yesterday");
    expect(agoText(ago(3 * 86_400_000), NOW)).toBe("3 days ago");
    expect(agoText("2026-11-12T10:00:00.000Z", NOW)).toBe("Nov 12");
  });

  it("says a span in minutes", () => {
    expect(minutesText(20_000)).toBe("under a minute");
    expect(minutesText(4 * 60_000 + 30_000)).toBe("4 min");
    expect(minutesText(2 * 3_600_000)).toBe("2 h");
  });
});

describe("what a row shows", () => {
  it("cuts the token where the API cut it", () => {
    expect(tokenPreview("ofrn_a1b2c3d")).toBe("ofrn_a1b2c3d…");
    expect(tokenPreview(null)).toBe("ofrn_…");
  });

  it("writes the version, or that there is none yet", () => {
    expect(versionText("0.14.2")).toBe("v0.14.2");
    expect(versionText("dev")).toBe("dev");
    expect(versionText(null)).toBe("no version yet");
  });

  it("names providers on chips and in the API's sentences", () => {
    expect(providerChip("anthropic")).toBe("Anthropic");
    expect(providerChip("openai-compatible")).toBe("Local models");
    expect(providerLabel("openai-compatible")).toBe("OpenAI-compatible");
    expect(providerChip("acme")).toBe("acme");
  });

  it("counts active runs as running, or waiting when the runner is away", () => {
    expect(activeRunsText({ activeRuns: 2, status: "online", lastSeenAt: ago(1_000) })).toBe("2 running");
    expect(activeRunsText({ activeRuns: 1, status: "offline", lastSeenAt: ago(600_000) })).toBe("1 waiting");
    expect(activeRunsText({ activeRuns: 0, status: "online", lastSeenAt: ago(1_000) })).toBeNull();
    expect(countText(3, 50)).toBe("3 of 50 runners");
  });
});

describe("a new runner's name", () => {
  it("is 1 to 60 characters, unique regardless of case", () => {
    expect(runnerNameProblem("  ")).toMatch(/^Name it/);
    expect(runnerNameProblem("x".repeat(61))).toBe("Use at most 60 characters.");
    expect(runnerNameProblem("build server", ["Build Server"])).toBe("There's a runner called build server already.");
    expect(runnerNameProblem(" Studio Mac mini ", ["Build server"])).toBeNull();
  });
});

describe("a runner's runs in a line", () => {
  it("counts running, waiting and the last day's, leaving out what is none", () => {
    const runs = [
      { status: "running", createdAt: ago(60_000) },
      { status: "queued", createdAt: ago(30_000) },
      { status: "failed", createdAt: ago(3_600_000) },
      { status: "finished", createdAt: ago(2 * 86_400_000) },
    ];
    expect(runsSummary(runs, NOW)).toBe("1 running · 1 waiting · 3 in the last day");
    expect(runsSummary([], NOW)).toBe("0 in the last day");
  });
});
