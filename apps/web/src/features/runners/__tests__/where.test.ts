import { describe, expect, it } from "vitest";
import type { AgentEntry } from "@/lib/agents";
import type { Runner } from "../types";
import {
  asWhere,
  canStartSomewhere,
  cloudReason,
  modelHint,
  runnerIdOf,
  runnerReason,
  runnerWhere,
  settleWhere,
  whereInput,
  whereName,
  whereOptions,
} from "../where";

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

const OTTERFLO = agent("otterflo", { name: "Otterflo", kind: "builtin", builtIn: true, logo: null });
const CLAUDE_CODE = agent("claude-code", { name: "Claude Code" });
const CODEX = agent("codex", { name: "Codex", available: false, unavailableReason: "unverified" });
const OPENCODE_ELSEWHERE = agent("opencode", { name: "OpenCode", available: false, unavailableReason: "not_installed" });

const runner = (name: string, serves: Partial<Runner["serves"]> = {}, overrides: Partial<Runner> = {}): Runner => ({
  id: `${name.toLowerCase().replace(/\W+/g, "-")}-id`,
  workspaceId: "ws",
  name,
  tokenStart: "ofrn_a1b2c3d",
  status: "online",
  lastSeenAt: "2026-11-25T10:00:00.000Z",
  version: "0.14.2",
  serves: { agents: ["otterflo", "claude-code", "opencode"], models: ["anthropic", "openai"], sandbox: true, sources: [], ...serves },
  activeRuns: 0,
  createdBy: null,
  createdAt: "2026-11-12T10:00:00.000Z",
  ...overrides,
});

const MAC = runner("Priya’s Mac");
const BUILD = runner("Build server", { agents: ["otterflo", "opencode"], models: ["openai", "openai-compatible"] }, { status: "offline" });
const NUC = runner("Office NUC", { agents: [], models: [] }, { status: "offline", lastSeenAt: null, version: null });

const SONNET = { provider: "anthropic", id: "claude-sonnet-5-5" };
const OWN_KEYS = [{ provider: "anthropic" }, { provider: "openai" }];
const INCLUDED_ONLY = [{ provider: "anthropic", included: true }];

describe("where values", () => {
  it("reads and writes runner:<id>", () => {
    expect(runnerWhere("abc")).toBe("runner:abc");
    expect(runnerIdOf("runner:abc")).toBe("abc");
    expect(runnerIdOf("runner:")).toBeNull();
    expect(runnerIdOf("docker")).toBeNull();
    expect(runnerIdOf(null)).toBeNull();
    expect(asWhere("runner:abc")).toBe("runner:abc");
    expect(asWhere("docker")).toBe("cloud");
    expect(asWhere(undefined)).toBe("cloud");
    expect(whereInput("cloud")).toBeUndefined();
    expect(whereInput("runner:abc")).toBe("runner:abc");
  });

  it("names a place for a card", () => {
    expect(whereName("cloud", [MAC])).toBe("Otterflo cloud");
    expect(whereName(`runner:${MAC.id}`, [MAC])).toBe("Priya’s Mac");
    expect(whereName("runner:gone", [MAC])).toBe("a runner");
  });
});

describe("why a runner can't take a run (the API's 400s)", () => {
  it("takes a run it can run, online or offline (runs wait for an offline runner)", () => {
    expect(runnerReason(MAC, { agent: CLAUDE_CODE, model: SONNET, providers: OWN_KEYS })).toBeNull();
    expect(runnerReason(BUILD, { agent: OTTERFLO, model: { provider: "openai", id: "gpt-6" }, providers: OWN_KEYS })).toBeNull();
  });

  it("refuses a runner that never connected first", () => {
    expect(runnerReason(NUC, { agent: CLAUDE_CODE, model: SONNET, providers: OWN_KEYS })).toEqual({
      kind: "never",
      short: "Hasn't connected yet",
      full: "The runner Office NUC hasn't connected yet, so Otterflo doesn't know what it can run. Start it with its token first.",
    });
  });

  it("refuses an agent whose image isn't on the machine, or that isn't verified", () => {
    expect(runnerReason(BUILD, { agent: CLAUDE_CODE, model: SONNET, providers: OWN_KEYS })).toEqual({
      kind: "agent",
      short: "Claude Code isn't on this machine",
      full: "Claude Code can't run on the runner Build server: its image isn't on that machine.",
    });
    const withCodex = runner("Codex box", { agents: ["codex"] });
    expect(runnerReason(withCodex, { agent: CODEX, model: SONNET, providers: OWN_KEYS })?.kind).toBe("agent");
  });

  it("refuses a model provider it has no key for, naming the ones it has", () => {
    expect(runnerReason(BUILD, { agent: OTTERFLO, model: SONNET, providers: OWN_KEYS })).toEqual({
      kind: "model",
      short: "No Anthropic key on this runner",
      full: "The runner Build server has no Anthropic key. Add it to the runner's settings, or pick a model it has a key for (OpenAI, OpenAI-compatible).",
    });
  });

  it("keeps the deployment's included models on its own runners", () => {
    expect(runnerReason(BUILD, { agent: OTTERFLO, model: SONNET, providers: INCLUDED_ONLY })).toEqual({
      kind: "model",
      short: "Included models run only on Otterflo's runners",
      full: "claude-sonnet-5-5 is one of this deployment's included models, which run only on its own runners. Pick a model the runner Build server has a key for (OpenAI, OpenAI-compatible).",
    });
    const noKeys = runner("Bare box", { models: [] });
    expect(runnerReason(noKeys, { agent: OTTERFLO, model: SONNET, providers: [] })?.full).toContain("has a key for (none yet)");
  });

  it("needs no key for an agent on the person's own sign-in", () => {
    const cursor = agent("cursor", { name: "Cursor", personalSignIn: true });
    const box = runner("Box", { agents: ["cursor"], models: [] });
    expect(runnerReason(box, { agent: cursor, model: SONNET, providers: OWN_KEYS })).toBeNull();
  });
});

describe("the places a run can go", () => {
  it("lists the cloud first, then runners by name, each with its presence", () => {
    const options = whereOptions([MAC, NUC, BUILD], { agent: CLAUDE_CODE, model: SONNET, providers: OWN_KEYS });
    expect(options.map((option) => [option.name, option.presence, option.reason?.kind ?? null])).toEqual([
      ["Otterflo cloud", null, null],
      ["Build server", "offline", "agent"],
      ["Office NUC", "never", "never"],
      ["Priya’s Mac", "online", null],
    ]);
  });

  it("is the cloud alone for members, who have no runners", () => {
    expect(whereOptions([], { agent: CLAUDE_CODE, model: SONNET, providers: OWN_KEYS }).map((option) => option.where)).toEqual(["cloud"]);
  });

  it("says why the cloud can't run an agent this server doesn't have", () => {
    expect(cloudReason(OPENCODE_ELSEWHERE)).toEqual({ kind: "cloud", short: "Not set up", full: "No runner here has OpenCode's sandbox image yet." });
    expect(cloudReason(CLAUDE_CODE)).toBeNull();
  });

  it("starts an agent only a runner has, on that runner", () => {
    expect(canStartSomewhere(OPENCODE_ELSEWHERE, [])).toBe(false);
    expect(canStartSomewhere(OPENCODE_ELSEWHERE, [NUC])).toBe(false);
    expect(canStartSomewhere(OPENCODE_ELSEWHERE, [BUILD])).toBe(true);
    expect(canStartSomewhere(CODEX, [runner("Codex box", { agents: ["codex"] })])).toBe(false);
  });
});

describe("settling where a run goes", () => {
  const options = whereOptions([MAC, BUILD, NUC], { agent: CLAUDE_CODE, model: SONNET, providers: OWN_KEYS });

  it("keeps a place that can take the run", () => {
    expect(settleWhere(options, `runner:${MAC.id}`)).toBe(`runner:${MAC.id}`);
    expect(settleWhere(options, "cloud")).toBe("cloud");
  });

  it("moves off a place that can't, to the first that can", () => {
    expect(settleWhere(options, `runner:${BUILD.id}`)).toBe("cloud");
    expect(settleWhere(options, "runner:removed")).toBe("cloud");
    const onlyMac = whereOptions([MAC], { agent: OPENCODE_ELSEWHERE, model: SONNET, providers: OWN_KEYS });
    expect(settleWhere(onlyMac, "cloud")).toBe(`runner:${MAC.id}`);
  });

  it("keeps a runner picked earlier until the runners load", () => {
    const cloudOnly = whereOptions([], { agent: CLAUDE_CODE, model: SONNET, providers: OWN_KEYS });
    expect(settleWhere(cloudOnly, `runner:${MAC.id}`, { loaded: false })).toBe(`runner:${MAC.id}`);
    expect(settleWhere(cloudOnly, `runner:${MAC.id}`, { loaded: true })).toBe("cloud");
  });

  it("keeps the place picked when nothing can take the run, so the API says why", () => {
    const none = whereOptions([BUILD], { agent: OPENCODE_ELSEWHERE, model: SONNET, providers: OWN_KEYS });
    expect(settleWhere(none, `runner:${BUILD.id}`)).toBe(`runner:${BUILD.id}`);
  });
});

describe("the model hint under the task's places", () => {
  it("names the keys a runner the model keeps out has", () => {
    const options = whereOptions([MAC, BUILD], { agent: OTTERFLO, model: SONNET, providers: OWN_KEYS });
    expect(modelHint(options)).toBe("Pick a model it has a key for (OpenAI, local) to use Build server");
  });

  it("is null when no runner waits on the model", () => {
    expect(modelHint(whereOptions([MAC], { agent: OTTERFLO, model: SONNET, providers: OWN_KEYS }))).toBeNull();
    expect(modelHint(whereOptions([BUILD], { agent: CLAUDE_CODE, model: SONNET, providers: OWN_KEYS }))).toBeNull();
  });
});
