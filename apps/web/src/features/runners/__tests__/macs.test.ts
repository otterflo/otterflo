import { describe, expect, it } from "vitest";
import type { AgentEntry } from "@/lib/agents";
import type { Runner } from "../types";
import {
  asleepText,
  canFinishInCloud,
  chatsOnlyReason,
  chatsOnlyText,
  cloudCostText,
  isMacRun,
  macAccountLine,
  macAccountOf,
  macIdOf,
  macOfRun,
  macPlanText,
  macReason,
  macWait,
  macWhere,
  MAC_AGENTS,
  planCostText,
  planName,
  runsOnMac,
  runsWithText,
} from "../macs";
import { runnerEnding, startAgainInput } from "../run-wait";
import { asWhere, canStartSomewhere, settleWhere, whereInput, whereName, whereOfSandbox, whereOptions } from "../where";

const agent = (id: string, overrides: Partial<AgentEntry> = {}): AgentEntry => ({
  id,
  name: id,
  kind: "coding",
  logo: id,
  builtIn: false,
  available: true,
  unavailableReason: null,
  enabled: true,
  personalSignIn: false,
  models: [],
  modelProviders: ["anthropic"],
  ...overrides,
});

const CLAUDE_CODE = agent("claude-code", { name: "Claude Code", models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", provider: "anthropic" }] });
const OPENCODE = agent("opencode", { name: "OpenCode" });
// Codex isn't verified in Otterflo cloud yet: unavailable there, and still runs on a Mac.
const CODEX = agent("codex", { name: "Codex", available: false, unavailableReason: "unverified", modelProviders: ["openai"] });
// Antigravity is never run in Otterflo cloud on a personal sign-in: on a Mac, for chats only.
const ANTIGRAVITY = agent("antigravity", { name: "Antigravity", available: false, unavailableReason: "unverified", personalSignIn: true, modelProviders: [] });

const mac = (overrides: Partial<Runner> = {}): Runner => ({
  id: "mac-1",
  workspaceId: "ws",
  name: "Alex’s Mac",
  tokenStart: "ofrn_a1b2c3d",
  status: "online",
  lastSeenAt: "2026-11-27T10:00:00.000Z",
  version: "0.0.1",
  serves: { agents: ["claude-code"], models: [], sandbox: false, sources: [] },
  activeRuns: 0,
  createdBy: null,
  createdAt: "2026-11-27T09:00:00.000Z",
  person: { userId: "alex", name: "Alex Morgan" },
  whenAway: "ask",
  claudeCode: { version: "2.1.323", plan: "max", email: "alex@acme.example" },
  ...overrides,
});

const ASLEEP = mac({ status: "offline", lastSeenAt: "2026-11-27T09:30:00.000Z" });
const CONTEXT = { agent: CLAUDE_CODE, model: null, providers: [{ provider: "anthropic" }] };

describe("where a run on a Mac goes", () => {
  it("writes and reads mac:<id>", () => {
    expect(macWhere("mac-1")).toBe("mac:mac-1");
    expect(macIdOf("mac:mac-1")).toBe("mac-1");
    expect(macIdOf("runner:mac-1")).toBeNull();
    expect(macIdOf("mac:")).toBeNull();
    expect(asWhere("mac:mac-1")).toBe("mac:mac-1");
    expect(whereInput("mac:mac-1")).toBe("mac:mac-1");
    expect(whereInput("runner:r-1")).toBe("runner:r-1");
    expect(whereInput("cloud")).toBeUndefined();
    expect(whereName("mac:mac-1", [], [mac()])).toBe("Alex’s Mac");
    expect(whereName("mac:gone", [], [])).toBe("your computer");
  });

  it("runs Claude Code and Codex only", () => {
    expect(runsOnMac(CLAUDE_CODE)).toBe(true);
    expect(runsOnMac(CODEX)).toBe(true);
    expect(runsOnMac(OPENCODE)).toBe(false);
    expect(runsOnMac(null)).toBe(false);
  });

  it("offers a Mac for Codex once the app there found it, with Codex's account", () => {
    const both = mac({
      serves: { agents: ["claude-code", "codex"], models: [], sandbox: false, sources: [] },
      accounts: {
        "claude-code": { version: "2.1.323", plan: "Max", email: "alex@acme.example", method: "claude.ai" },
        codex: { version: "0.171.0", plan: "Plus", email: "alex@acme.example", method: "chatgpt" },
      },
    });
    const options = whereOptions([], { ...CONTEXT, agent: CODEX }, [both]);
    expect(options.map((option) => [option.kind, option.agentId ?? null, option.reason?.kind ?? null])).toEqual([
      ["cloud", null, "cloud"],
      ["mac", "codex", null],
    ]);
    // Not found there: the API's own words, Codex's.
    expect(whereOptions([], { ...CONTEXT, agent: CODEX }, [mac()])[1]!.reason).toEqual({
      kind: "agent",
      short: "Codex isn’t set up there",
      full: "The Otterflo app on Alex’s Mac didn't find Codex and its ACP adapter. Set them up there, then try again.",
    });
    // Off in the cloud, on in the person's Mac.
    expect(canStartSomewhere(CODEX, [], [both])).toBe(true);
    expect(canStartSomewhere(CODEX, [], [mac()])).toBe(false);
    expect(macAccountLine(macAccountOf(both, "codex"), "codex")).toBe("Your own Codex · Plus plan · alex@acme.example");
    expect(macAccountLine({ version: null, plan: null, email: null, method: "apiKey" }, "codex")).toBe("Your own Codex · OpenAI API key");
    // An older server: Claude Code's account only, under claudeCode.
    expect(macAccountOf(mac(), "claude-code")?.plan).toBe("max");
    expect(macAccountOf(mac(), "codex")).toBeNull();
    expect([planCostText("codex"), planCostText("claude-code"), planCostText(null)]).toEqual(["Your ChatGPT plan", "Your Claude plan", "Your Claude plan"]);
  });

  it("offers the person's Macs after the cloud, for Claude Code only", () => {
    const options = whereOptions([], CONTEXT, [mac()]);
    expect(options.map((option) => [option.kind, option.where, option.name, option.reason])).toEqual([
      ["cloud", "cloud", "Otterflo cloud", null],
      ["mac", "mac:mac-1", "Alex’s Mac", null],
    ]);
    expect(whereOptions([], { ...CONTEXT, agent: OPENCODE }, [mac()]).map((option) => option.kind)).toEqual(["cloud"]);
  });

  it("keeps an asleep Mac in the picker, disabled, with W119's line", () => {
    const [, asleep] = whereOptions([], CONTEXT, [ASLEEP]);
    expect(asleep?.reason).toEqual({ kind: "away", short: "Asleep", full: "Alex’s Mac is asleep. Wake it to use it." });
    expect(asleepText("Alex’s Mac")).toBe("Alex’s Mac is asleep. Wake it to use it.");
    // The picked Mac gives way to the cloud while it sleeps.
    expect(settleWhere(whereOptions([], CONTEXT, [ASLEEP]), "mac:mac-1")).toBe("cloud");
    expect(settleWhere(whereOptions([], CONTEXT, [mac()]), "mac:mac-1")).toBe("mac:mac-1");
  });

  it("keeps a Mac picked earlier while the Macs load", () => {
    expect(settleWhere(whereOptions([], CONTEXT, []), "mac:mac-1", { loaded: false })).toBe("mac:mac-1");
    expect(settleWhere(whereOptions([], CONTEXT, []), "mac:mac-1", { loaded: true })).toBe("cloud");
  });

  it("says why a Mac can't take the run, as the API does", () => {
    expect(macReason(mac({ lastSeenAt: null }))?.full).toBe(
      "Alex’s Mac hasn't connected yet. Turn on Run my tasks on this computer in the Otterflo app there.",
    );
    expect(macReason(mac({ serves: { agents: [], models: [], sandbox: false, sources: [] } }))?.full).toBe(
      "The Otterflo app on Alex’s Mac didn't find Claude Code and its ACP adapter. Set them up there, then try again.",
    );
    expect(macReason(mac())).toBeNull();
  });

  it("lets Claude Code start on a Mac when the cloud can't run it", () => {
    const offCloud = { ...CLAUDE_CODE, available: false, unavailableReason: "not_installed" as const };
    expect(canStartSomewhere(offCloud, [], [mac()])).toBe(true);
    expect(canStartSomewhere(offCloud, [], [ASLEEP])).toBe(false);
    expect(canStartSomewhere({ ...offCloud, enabled: false }, [], [mac()])).toBe(false);
    expect(canStartSomewhere({ ...OPENCODE, available: false }, [], [mac()])).toBe(false);
  });

  it("runs a run again where it ran, a Mac included", () => {
    expect(whereOfSandbox({ kind: "mac", runnerId: "mac-1", name: "Alex’s Mac" })).toBe("mac:mac-1");
    expect(whereOfSandbox({ kind: "runner", runnerId: "r-1" })).toBe("runner:r-1");
    expect(whereOfSandbox({ kind: "docker" })).toBe("docker");
    expect(whereOfSandbox(null)).toBeUndefined();
    const again = startAgainInput({
      agent: { id: "claude-code" },
      model: { provider: "anthropic", id: "default" },
      sandbox: { kind: "mac", runnerId: "mac-1", name: "Alex’s Mac" },
      budget: { maxCostCents: 500, maxMinutes: 30 },
      mode: "ask_before_changes",
    });
    expect(again.where).toBe("mac:mac-1");
  });
});

describe("Antigravity on a Mac, for chats only", () => {
  const withAgy = mac({
    name: "Alex’s MacBook Pro",
    serves: { agents: ["claude-code", "antigravity"], models: [], sandbox: false, sources: [] },
    accounts: {
      "claude-code": { version: "2.1.323", plan: "Max", email: "alex@acme.example", method: "claude.ai" },
      antigravity: { version: "1.5.14", plan: null, email: null, method: "oauth-personal" },
    },
  });

  it("is one of the agents a Mac runs, on the person's Google plan", () => {
    expect(MAC_AGENTS.find((entry) => entry.id === "antigravity")).toMatchObject({ name: "Antigravity", planText: "Your Google plan", chatsOnly: true });
    expect(runsOnMac(ANTIGRAVITY)).toBe(true);
    expect(planCostText("antigravity")).toBe("Your Google plan");
  });

  it("offers the person's Mac in a chat once its heartbeat lists Antigravity, signed in", () => {
    const options = whereOptions([], { ...CONTEXT, agent: ANTIGRAVITY, kind: "chat" }, [withAgy]);
    expect(options.map((option) => [option.kind, option.agentId ?? null, option.reason?.kind ?? null])).toEqual([
      ["cloud", null, "cloud"],
      ["mac", "antigravity", null],
    ]);
    expect(settleWhere(options, "cloud")).toBe("mac:mac-1");
    expect(canStartSomewhere(ANTIGRAVITY, [], [withAgy], "chat")).toBe(true);
    expect(macAccountLine(macAccountOf(withAgy, "antigravity"), "antigravity")).toBe("Your own Antigravity · Signed in");
    // Not listed there: the API's own words.
    expect(whereOptions([], { ...CONTEXT, agent: ANTIGRAVITY, kind: "chat" }, [mac()])[1]!.reason?.full).toBe(
      "The Otterflo app on Alex’s Mac didn't find Antigravity and its ACP adapter. Set them up there, then try again.",
    );
  });

  it("isn't offered for a task: the Mac is off, with the API's sentence", () => {
    const [, onMac] = whereOptions([], { ...CONTEXT, agent: ANTIGRAVITY, kind: "task" }, [withAgy]);
    expect(onMac?.reason).toEqual({ kind: "chats", short: "Chats only", full: "Antigravity runs on your computer only for chats you type yourself." });
    // A task's when the kind isn't said, as the API refuses any start but a chat the person types.
    expect(whereOptions([], { ...CONTEXT, agent: ANTIGRAVITY }, [withAgy])[1]?.reason?.kind).toBe("chats");
    expect(canStartSomewhere(ANTIGRAVITY, [], [withAgy])).toBe(false);
    expect(macReason(withAgy, ANTIGRAVITY, "task")?.full).toBe(chatsOnlyText("Antigravity"));
    // The same sentence for the task picker's Antigravity, Mac or not; nothing for the others.
    expect(chatsOnlyReason(ANTIGRAVITY, "task")?.full).toBe("Antigravity runs on your computer only for chats you type yourself.");
    expect(chatsOnlyReason(ANTIGRAVITY, "chat")).toBeNull();
    expect(chatsOnlyReason(CODEX, "task")).toBeNull();
    // Claude Code and Codex take tasks there as before.
    expect(macReason(withAgy, CLAUDE_CODE, "task")).toBeNull();
  });

  it("never finishes in Otterflo cloud", () => {
    const base = { viewerId: "alex", startedBy: "alex", mac: { whenAway: "ask" as const } };
    const cloudAgent = { available: true, enabled: true, models: [{ provider: "google", id: "gemini-3-pro" }] };
    expect(canFinishInCloud({ ...base, cloudAgent, agentId: "antigravity" })).toBe(false);
    expect(canFinishInCloud({ ...base, cloudAgent, agentId: "claude-code" })).toBe(true);
  });

  it("writes D19's Runs with for it", () => {
    expect(runsWithText(null, "Antigravity", "oauth-personal", "antigravity")).toBe("Your Antigravity · Google plan · Chats you type only");
  });
});

describe("a Mac's Claude Code in words", () => {
  it("names the plan with a capital", () => {
    expect(planName("max")).toBe("Max");
    expect(planName(" pro ")).toBe("Pro");
    expect(planName("")).toBeNull();
    expect(planName(null)).toBeNull();
  });

  it("writes W119's account line, leaving out what the Mac didn't say", () => {
    expect(macAccountLine({ version: "2.1.323", plan: "max", email: "alex@acme.example" })).toBe(
      "Your own Claude Code · Max plan · alex@acme.example",
    );
    expect(macAccountLine({ version: null, plan: null, email: "alex@acme.example" })).toBe("Your own Claude Code · alex@acme.example");
    expect(macAccountLine(null)).toBe("Your own Claude Code");
  });

  it("writes D19's Runs with", () => {
    expect(runsWithText("max")).toBe("Your Claude Code · Max plan");
    expect(runsWithText(null)).toBe("Your Claude Code");
  });
});

describe("a run on a Mac", () => {
  const run = { sandbox: { kind: "mac", runnerId: "mac-1", name: "Alex’s Mac" } };

  it("shows the plan words the API fixed at its start, else its agent's", () => {
    expect(macPlanText({ sandbox: { ...run.sandbox, plan: "Your OpenAI API key" }, agent: { id: "codex" } })).toBe("Your OpenAI API key");
    expect(macPlanText({ sandbox: run.sandbox, agent: { id: "codex" } })).toBe("Your ChatGPT plan");
    expect(macPlanText({ sandbox: { ...run.sandbox, plan: " " }, agent: { id: "antigravity" } })).toBe("Your Google plan");
    expect(macPlanText({ sandbox: run.sandbox, agent: null })).toBe("Your Claude plan");
  });

  it("is told apart from other runs, with the Mac's name", () => {
    expect(isMacRun(run)).toBe(true);
    expect(isMacRun({ sandbox: { kind: "runner", runnerId: "r-1" } })).toBe(false);
    expect(macOfRun(run)).toEqual({ runnerId: "mac-1", name: "Alex’s Mac" });
    expect(macOfRun({ sandbox: { kind: "mac" } })).toEqual({ runnerId: null, name: "their computer" });
    expect(macOfRun({ sandbox: null })).toBeNull();
  });

  it("waits while the Mac is away, saying where it paused", () => {
    expect(macWait({ status: "running" }, ASLEEP, 3)).toEqual({ title: "Waiting for Alex’s Mac", detail: "Paused at step 3 · picks up when it wakes" });
    expect(macWait({ status: "waiting_approval" }, ASLEEP, 1)?.detail).toBe("Paused at step 1 · picks up when it wakes");
    expect(macWait({ status: "queued" }, ASLEEP, 0)).toEqual({ title: "Waiting for Alex’s Mac", detail: "Starts when it wakes" });
  });

  it("doesn't wait while the Mac is online, once the run ended, or for someone who can't see the Mac", () => {
    expect(macWait({ status: "running" }, mac(), 3)).toBeNull();
    expect(macWait({ status: "finished" }, ASLEEP, 3)).toBeNull();
    expect(macWait({ status: "running" }, null, 3)).toBeNull();
  });

  it("reads the API's Mac endings", () => {
    expect(runnerEnding("Alex’s Mac was away for a day, so this run ended. Start it again, or run it in Otterflo cloud.")).toEqual({
      kind: "offline",
      runnerName: "Alex’s Mac",
      canStartAgain: true,
    });
    expect(runnerEnding("The Otterflo app on Alex’s Mac quit while Claude Code was working on this run. Start the run again.")).toEqual({
      kind: "stopped",
      runnerName: "Alex’s Mac",
      canStartAgain: true,
    });
    expect(runnerEnding("The Otterflo app on Alex’s Mac restarted or lost this run. Start the run again.")?.kind).toBe("lost");
    expect(runnerEnding("Run my tasks on this Mac was turned off on Alex’s Mac, so this run ended.")).toEqual({
      kind: "removed",
      runnerName: "Alex’s Mac",
      canStartAgain: false,
    });
  });
});

describe("Finish in Otterflo cloud", () => {
  const cloudAgent = { available: true, enabled: true, models: [{ provider: "anthropic", id: "claude-sonnet-5-5" }] };
  const base = { viewerId: "alex", startedBy: "alex", mac: { whenAway: "ask" as const }, cloudAgent };

  it("is offered to the run's person when their Mac asks and the cloud can run Claude Code", () => {
    expect(canFinishInCloud(base)).toBe(true);
    // An older server leaves whenAway out: asking is the default.
    expect(canFinishInCloud({ ...base, mac: { whenAway: null } })).toBe(true);
  });

  it("isn't offered to anyone else, on a Mac set to wait, or when the cloud has no Claude Code or key", () => {
    expect(canFinishInCloud({ ...base, viewerId: "sam" })).toBe(false);
    expect(canFinishInCloud({ ...base, mac: { whenAway: "wait" } })).toBe(false);
    expect(canFinishInCloud({ ...base, mac: null })).toBe(false);
    expect(canFinishInCloud({ ...base, cloudAgent: { ...cloudAgent, available: false } })).toBe(false);
    expect(canFinishInCloud({ ...base, cloudAgent: { ...cloudAgent, enabled: false } })).toBe(false);
    expect(canFinishInCloud({ ...base, cloudAgent: { ...cloudAgent, models: [] } })).toBe(false);
    expect(canFinishInCloud({ ...base, cloudAgent: null })).toBe(false);
  });

  it("isn't offered for a Codex run while the cloud can't run Codex", () => {
    const base = { viewerId: "alex", startedBy: "alex", mac: { whenAway: "ask" as const } };
    expect(canFinishInCloud({ ...base, cloudAgent: { available: false, enabled: true, models: [] } })).toBe(false);
  });

  it("says what the cloud costs", () => {
    expect(cloudCostText("Acme")).toBe("The cloud uses Acme’s keys, so it costs Acme, not your plan");
  });
});
