import { describe, expect, it } from "vitest";
import { ranFor, runnerEnding, runnerWait, startAgainInput } from "../run-wait";

const now = new Date("2026-11-25T12:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

const offline = { name: "Build server", status: "offline" as const, lastSeenAt: minutesAgo(4) };
const online = { name: "Alex’s Mac", status: "online" as const, lastSeenAt: minutesAgo(0.1) };
const never = { name: "Office NUC", status: "offline" as const, lastSeenAt: null };

describe("runnerWait", () => {
  it("is null for a run on Otterflo cloud", () => {
    expect(runnerWait({ status: "queued", createdAt: minutesAgo(1), runnerId: null }, null, now)).toBeNull();
  });

  it("waits for an offline runner, with the minutes left of its ten", () => {
    const wait = runnerWait({ status: "queued", createdAt: minutesAgo(4), runnerId: "r1" }, offline, now);
    expect(wait).toEqual({
      title: "Waiting for Build server",
      detail: "offline 4 min · starts when it's back",
      deadline: "ends in 6 min if it stays offline",
      elapsed: 0.4,
      tone: "offline",
    });
  });

  it("never counts more than its ten minutes, when the server's clock is ahead of the browser's", () => {
    const wait = runnerWait({ status: "queued", createdAt: minutesAgo(-0.5), runnerId: "r1" }, offline, now);
    expect(wait?.deadline).toBe("ends in 10 min if it stays offline");
    expect(wait?.elapsed).toBe(0);
  });

  it("waits for a busy runner that is online", () => {
    const wait = runnerWait({ status: "queued", createdAt: minutesAgo(2), runnerId: "r1" }, online, now);
    expect(wait?.title).toBe("Waiting for Alex’s Mac");
    expect(wait?.detail).toBe("online · starts when it has room");
    expect(wait?.deadline).toBe("ends in 8 min if Alex’s Mac doesn't pick it up");
    expect(wait?.tone).toBe("busy");
  });

  it("says a runner that never connected isn't connected yet", () => {
    const wait = runnerWait({ status: "queued", createdAt: minutesAgo(1), runnerId: "r1" }, never, now);
    expect(wait?.detail).toBe("not connected yet · starts when it's back");
    expect(wait?.deadline).toBe("ends in 9 min if it stays offline");
  });

  it("names no runner for members, who can't see runners", () => {
    const wait = runnerWait({ status: "queued", createdAt: minutesAgo(3), runnerId: "r1" }, null, now);
    expect(wait?.title).toBe("Waiting for its runner");
    expect(wait?.detail).toBe("starts when the runner picks it up");
    expect(wait?.deadline).toBe("ends in 7 min if no runner picks it up");
  });

  it("says the last minute, and never goes past full", () => {
    const last = runnerWait({ status: "queued", createdAt: minutesAgo(9.5), runnerId: "r1" }, offline, now);
    expect(last?.deadline).toBe("ends within a minute if it stays offline");
    const over = runnerWait({ status: "queued", createdAt: minutesAgo(12), runnerId: "r1" }, offline, now);
    expect(over?.elapsed).toBe(1);
  });

  it("counts a running run's ten minutes from when its runner went quiet", () => {
    const wait = runnerWait({ status: "running", createdAt: minutesAgo(20), runnerId: "r1" }, offline, now);
    expect(wait?.title).toBe("Build server went offline");
    expect(wait?.detail).toBe("offline 4 min · carries on when it's back");
    // Offline after 60 seconds without a heartbeat, then 10 minutes: 11 minutes from the last one.
    expect(wait?.deadline).toBe("ends in 7 min if it stays offline");
  });

  it("is null for a running run whose runner is online", () => {
    expect(runnerWait({ status: "running", createdAt: minutesAgo(2), runnerId: "r1" }, online, now)).toBeNull();
  });
});

describe("runnerEnding", () => {
  it("reads a remote runner's stop on purpose, only for a run that went to one (server runners say it on deploys)", () => {
    const stopped = "The runner stopped while Otterflo was working on this run. It can't pick up where it left off yet, so start the run again.";
    expect(runnerEnding(stopped, { onRemoteRunner: true })).toEqual({ kind: "stopped", runnerName: null, canStartAgain: true });
    expect(runnerEnding(`${stopped} The file it changed was saved.`, { onRemoteRunner: true })?.kind).toBe("stopped");
    expect(runnerEnding(stopped)).toBeNull();
  });

  it("reads each of the API's endings", () => {
    expect(runnerEnding("The runner restarted while Claude Code was working on this run. Start the run again.")).toEqual({
      kind: "restarted",
      runnerName: null,
      canStartAgain: true,
    });
    expect(runnerEnding("The runner Alex’s Mac restarted or lost this run. Start the run again.")).toEqual({
      kind: "lost",
      runnerName: "Alex’s Mac",
      canStartAgain: true,
    });
    expect(runnerEnding("The runner Build server is offline.")).toEqual({ kind: "offline", runnerName: "Build server", canStartAgain: true });
    expect(runnerEnding("The runner Build server didn't pick up this run within 10 minutes.")).toEqual({
      kind: "not-picked-up",
      runnerName: "Build server",
      canStartAgain: true,
    });
    expect(runnerEnding("The runner Alex’s Mac was removed, so this run ended.")).toEqual({
      kind: "removed",
      runnerName: "Alex’s Mac",
      canStartAgain: false,
    });
  });

  it("is null for other failures", () => {
    expect(runnerEnding(null)).toBeNull();
    expect(runnerEnding("")).toBeNull();
    expect(runnerEnding("No model key for Anthropic.")).toBeNull();
    expect(runnerEnding("The runner is busy.")).toBeNull();
  });
});

describe("ranFor", () => {
  it("says how long it ran", () => {
    expect(ranFor(minutesAgo(6), now.toISOString())).toBe("ran 6 min before it ended");
    expect(ranFor(minutesAgo(0.2), now.toISOString())).toBe("ran under a minute before it ended");
  });

  it("is null when it never started or hasn't ended", () => {
    expect(ranFor(null, now.toISOString())).toBeNull();
    expect(ranFor(minutesAgo(3), null)).toBeNull();
  });
});

describe("startAgainInput", () => {
  const base = {
    agent: { id: "claude-code" },
    model: { provider: "anthropic", id: "claude-sonnet-5-5" },
    budget: { maxCostCents: 500, maxMinutes: 30 },
    mode: "accept_edits" as const,
  };

  it("starts on the same runner", () => {
    expect(startAgainInput({ ...base, sandbox: { kind: "runner", runnerId: "r1" } })).toEqual({
      agent: "claude-code",
      model: { provider: "anthropic", id: "claude-sonnet-5-5" },
      where: "runner:r1",
      budget: { maxCostCents: 500, maxMinutes: 30 },
      mode: "accept_edits",
    });
  });

  it("keeps a sandbox kind, and takes no where without a sandbox", () => {
    expect(startAgainInput({ ...base, sandbox: { kind: "docker" } }).where).toBe("docker");
    expect(startAgainInput({ ...base, sandbox: null })).not.toHaveProperty("where");
  });

  it("starts a run on Auto again on Auto, at its effort", () => {
    const auto = { ...base, agent: { id: "otterflo" }, sandbox: null, auto: true, effort: "xhigh" as const };
    expect(startAgainInput(auto)).toEqual({
      agent: "otterflo",
      model: { provider: "auto", id: "auto" },
      effort: "xhigh",
      budget: { maxCostCents: 500, maxMinutes: 30 },
      mode: "accept_edits",
    });
    // A run from an older server: its model, at the defaults.
    expect(startAgainInput({ ...base, agent: { id: "otterflo" }, sandbox: null })).not.toHaveProperty("effort");
  });
});

describe("startAgainInput, plan first", () => {
  it("plans first again when it did", () => {
    const run = { agent: { id: "claude-code" }, model: { provider: "anthropic", id: "claude-sonnet-5-5" }, budget: { maxCostCents: 500, maxMinutes: 30 }, mode: "auto" as const };
    expect(startAgainInput({ ...run, sandbox: { kind: "runner", runnerId: "r1" }, planFirst: true })).toMatchObject({ where: "runner:r1", mode: "auto", planFirst: true });
    expect(startAgainInput({ ...run, sandbox: { kind: "runner", runnerId: "r1" }, planFirst: false })).not.toHaveProperty("planFirst");
  });
});
