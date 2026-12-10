import { describe, expect, it } from "vitest";
// The registry the API builds the agents list from, and how an MCP client becomes an agent.
import { AGENTS, agentForClient, findAgent } from "../../../../../../packages/agent-registry/index.js";
import { BUILT_IN_AGENT_ID, type AgentEntry, type AgentModel } from "@/lib/agents";
import {
  assignInput,
  ASSISTANTS_SHOWN,
  budgetChoices,
  budgetKey,
  clampMode,
  filterAgents,
  initialPickerState,
  modeAllowed,
  modelChoices,
  pickerAgents,
  pickerReducer,
  pickerRows,
  pickerWhereOptions,
  PICKER_MEMORY_VERSION,
  primaryAction,
  providerName,
  rememberedMode,
  RUNNERS_SHOWN,
  startRunInput,
  type PickerContext,
} from "../picker-state";
import type { Runner } from "@/features/runners/types";
import type { RunMode } from "../types";

const SONNET: AgentModel = { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", provider: "anthropic" };
const OPUS: AgentModel = { id: "claude-opus-5-5", name: "Claude Opus 5.5", provider: "anthropic" };
const GPT: AgentModel = { id: "gpt-6", name: "GPT-6", provider: "openai" };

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
  models: [SONNET],
  modelProviders: ["anthropic"],
  ...overrides,
});

/** An agents list as `GET /v1/workspaces/:id/agents` sends it. */
const LIST: AgentEntry[] = [
  agent("otterflo", { name: "Otterflo", kind: "builtin", builtIn: true, logo: null, models: [SONNET, OPUS, GPT] }),
  agent("claude-code", { name: "Claude Code", models: [SONNET, OPUS] }),
  agent("codex", { name: "Codex", available: false, unavailableReason: "unverified", models: [] }),
  agent("opencode", { name: "OpenCode", enabled: false }),
  agent("cursor", { name: "Cursor", available: false, unavailableReason: "unverified", models: [], personalSignIn: true }),
  agent("chatgpt", { name: "ChatGPT", kind: "mcp", available: false, models: [], modelProviders: [], personalSignIn: true }),
  agent("claude", { name: "Claude", kind: "mcp", available: false, models: [], modelProviders: [], personalSignIn: true }),
  agent("gemini", { name: "Gemini", kind: "mcp", available: false, enabled: false, models: [], modelProviders: [] }),
];

/** The agents list the API would build from the registry, with every agent on. */
const FROM_REGISTRY: AgentEntry[] = AGENTS.map((entry) => ({
  id: entry.id,
  name: entry.name,
  kind: entry.kind,
  logo: entry.logo,
  builtIn: entry.builtIn,
  available: entry.kind !== "mcp" && entry.available,
  unavailableReason: entry.kind === "coding" && !entry.available ? "unverified" : null,
  enabled: true,
  personalSignIn: entry.personalSignIn,
  models: entry.kind === "mcp" || entry.modelProviders.length === 0 ? [] : [SONNET],
  modelProviders: [...entry.modelProviders],
}));

const SETTINGS = {
  defaultAgent: null as string | null,
  defaultModel: { provider: "anthropic", id: "claude-sonnet-5-5" },
  defaultBudget: { maxCostCents: 500, maxMinutes: 30 },
  maxRunMode: "accept_edits" as RunMode,
};

function context(
  list: readonly AgentEntry[] = LIST,
  overrides: Partial<typeof SETTINGS> = {},
  remote: { runners?: Runner[]; providers?: Array<{ provider: string; included?: boolean }> } = {},
): PickerContext {
  const settings = { ...SETTINGS, ...overrides };
  const { runners, assistants } = pickerAgents(list, { defaultModel: settings.defaultModel }, remote.runners);
  return {
    agents: [...runners, ...assistants],
    budgets: budgetChoices(settings.defaultBudget),
    maxRunMode: settings.maxRunMode,
    defaultAgent: settings.defaultAgent,
    defaultBudgetKey: budgetKey(settings.defaultBudget),
    runners: remote.runners,
    providers: remote.providers,
  };
}

/** Remote runners, as `GET /v1/workspaces/:id/runners` lists them. */
const runner = (id: string, name: string, serves: Partial<Runner["serves"]> = {}, overrides: Partial<Runner> = {}): Runner => ({
  id,
  workspaceId: "ws",
  name,
  tokenStart: "ofrn_a1b2c3d",
  status: "online",
  lastSeenAt: "2026-11-25T10:00:00.000Z",
  version: "0.14.2",
  serves: { agents: ["otterflo", "claude-code"], models: ["anthropic"], sandbox: true, sources: [], ...serves },
  activeRuns: 0,
  createdBy: null,
  createdAt: "2026-11-12T10:00:00.000Z",
  ...overrides,
});
const MAC = runner("11111111-1111-4111-8111-111111111111", "Alex’s Mac");
const BUILD = runner("22222222-2222-4222-8222-222222222222", "Build server", { agents: ["otterflo", "opencode"], models: ["openai"] });
const OWN_KEYS = [{ provider: "anthropic" }, { provider: "openai" }];

describe("the picker's agents", () => {
  it("lists the agents list's agents: those that run first, then assistants, leaving out the ones turned off", () => {
    const { runners, assistants } = pickerAgents(LIST);
    expect(runners.map((item) => item.id)).toEqual(["otterflo", "claude-code", "codex", "cursor"]);
    expect(assistants.map((item) => item.id)).toEqual(["chatgpt", "claude"]);
  });

  it("names the built-in agent for a list and grays out agents this server can't run, with why", () => {
    const { runners } = pickerAgents(LIST);
    expect(runners[0]).toMatchObject({ name: "Otterflo agent", kind: "builtin", available: true, reason: null, logo: null });
    expect(runners.find((item) => item.id === "codex")).toMatchObject({ available: false, reason: { short: "Soon" } });
  });

  it("offers assistants for assignment even though Otterflo can't start them", () => {
    const { assistants } = pickerAgents(LIST);
    expect(assistants.every((item) => item.available && item.reason === null && item.models.length === 0)).toBe(true);
  });

  it("assigns every assistant it offers by the id next_task matches", () => {
    const { assistants } = pickerAgents(FROM_REGISTRY);
    expect(assistants).toHaveLength(AGENTS.filter((entry) => entry.kind === "mcp").length);
    for (const assistant of assistants) {
      expect(assignInput(assistant)).toEqual({ assignee: `agent:${assistant.id}` });
      // An MCP client acts as the registry agent it is, by its id, a `clientInfo.name` its product
      // sends (mcpClientNames) or a prefix of one, and next_task hands it agent:<that id>'s tasks.
      const registry = AGENTS.find((entry) => entry.id === assistant.id)!;
      for (const client of [registry.id, ...registry.mcpClientNames]) expect(agentForClient(client)?.id, client).toBe(assistant.id);
      for (const prefix of registry.mcpClientNamePrefixes) expect(agentForClient(`${prefix}otterflo`)?.id, prefix).toBe(assistant.id);
    }
  });

  it("never assigns a client name or a logo name in place of an agent's id", () => {
    const ids = pickerAgents(FROM_REGISTRY).assistants.map((item) => item.id);
    // Claude's MCP client says claude-ai; the Gemini app is gemini; meta-muse is Muse's logo.
    for (const stale of ["claude-ai", "gemini-app", "meta-muse"]) {
      expect(ids).not.toContain(stale);
      expect(findAgent(stale)).toBeUndefined();
    }
    expect(ids).toEqual(expect.arrayContaining(["claude", "gemini", "muse", "chatgpt", "grok-bot"]));
  });

  it("assigns and starts only ids the registry lists", () => {
    const registryIds = new Set(AGENTS.map((entry) => entry.id));
    // Every agent that runs can start here, so each one's start is checked too.
    const ctx = context(
      FROM_REGISTRY.map((entry) => (entry.kind === "mcp" ? entry : { ...entry, available: true, unavailableReason: null })),
      { maxRunMode: "full_access" },
    );
    let assigned = 0;
    let started = 0;
    for (const agent of ctx.agents) {
      const assign = assignInput(agent);
      if (assign) {
        assigned++;
        expect(registryIds.has(assign.assignee.replace(/^agent:/, "")), assign.assignee).toBe(true);
      }
      const state = pickerReducer(initialPickerState(ctx), { type: "agent", id: agent.id }, ctx);
      const start = state.agentId === agent.id ? startRunInput(state, ctx) : null;
      if (start) {
        started++;
        expect(registryIds.has(start.agent), start.agent).toBe(true);
      }
    }
    expect(assigned).toBe(AGENTS.filter((entry) => entry.kind === "mcp").length);
    expect(started).toBe(AGENTS.filter((entry) => entry.kind !== "mcp").length);
    expect(registryIds.has(BUILT_IN_AGENT_ID)).toBe(true);
  });

  it("starts agents by their registry ids: Gemini CLI and Grok Build included", () => {
    const { runners } = pickerAgents(FROM_REGISTRY);
    expect(runners.map((item) => item.id)).toEqual(expect.arrayContaining(["otterflo", "claude-code", "gemini-cli", "grok-build"]));
    expect(runners.every((item) => item.kind !== "mcp")).toBe(true);
  });

  it("shows ten agents that run and five assistants before N more", () => {
    const { runners, assistants } = pickerAgents(FROM_REGISTRY);
    expect(runners.filter((item) => !item.more)).toHaveLength(Math.min(RUNNERS_SHOWN, runners.length));
    expect(assistants.filter((item) => !item.more)).toHaveLength(ASSISTANTS_SHOWN);
    expect(assistants.slice(ASSISTANTS_SHOWN).every((item) => item.more)).toBe(true);
  });

  it("finds agents by name, ignoring case", () => {
    const { runners } = pickerAgents(LIST);
    expect(filterAgents(runners, " CLAUDE").map((item) => item.id)).toEqual(["claude-code"]);
    expect(filterAgents(runners, "")).toHaveLength(runners.length);
  });
});

describe("models", () => {
  it("offers each agent its own models, the workspace's default first", () => {
    const choices = modelChoices([OPUS, SONNET, GPT, SONNET], { defaultModel: { provider: "anthropic", id: "claude-sonnet-5-5" } });
    expect(choices.map((choice) => choice.key)).toEqual(["anthropic/claude-sonnet-5-5", "anthropic/claude-opus-5-5", "openai/gpt-6"]);
    expect(choices[0]).toMatchObject({ label: "Claude Sonnet 5.5", detail: "Anthropic · default" });
  });

  it("doesn't offer the default model to an agent that can't use it", () => {
    expect(modelChoices([GPT], { defaultModel: { provider: "anthropic", id: "claude-sonnet-5-5" } }).map((choice) => choice.key)).toEqual([
      "openai/gpt-6",
    ]);
  });

  it("names providers by the workspace's label, else the company", () => {
    expect(providerName("openai-compatible", [{ provider: "openai-compatible", label: "Local models" }])).toBe("Local models");
    expect(providerName("mistral")).toBe("Mistral");
  });

  it("keeps the model when the next agent offers it, and takes the agent's first otherwise", () => {
    const ctx = context(LIST, { maxRunMode: "full_access" });
    let state = initialPickerState(ctx);
    state = pickerReducer(state, { type: "model", key: "openai/gpt-6" }, ctx);
    expect(state.modelKey).toBe("openai/gpt-6");
    state = pickerReducer(state, { type: "agent", id: "claude-code" }, ctx);
    expect(state.modelKey).toBe("anthropic/claude-sonnet-5-5");
    state = pickerReducer(state, { type: "model", key: "openai/gpt-6" }, ctx);
    expect(state.modelKey).toBe("anthropic/claude-sonnet-5-5");
  });
});

describe("the picker's state", () => {
  it("opens on the built-in agent with the workspace's defaults, the mode within the cap", () => {
    const state = initialPickerState(context(), { mode: "full_access" });
    expect(state).toMatchObject({
      agentId: "otterflo",
      modelKey: "anthropic/claude-sonnet-5-5",
      mode: "accept_edits",
      budgetKey: "500/30",
      where: "docker",
    });
  });

  it("opens on what was picked last time while it's still offered", () => {
    expect(initialPickerState(context(), { agentId: "claude-code", modelKey: "anthropic/claude-opus-5-5" })).toMatchObject({
      agentId: "claude-code",
      modelKey: "anthropic/claude-opus-5-5",
    });
    expect(initialPickerState(context(), { agentId: "claude" }).agentId).toBe("claude");
    expect(initialPickerState(context(), { agentId: "opencode" }).agentId).toBe("otterflo");
    expect(initialPickerState(context(), { agentId: "codex" }).agentId).toBe("otterflo");
  });

  it("opens on the workspace's default agent when it can start", () => {
    expect(initialPickerState(context(LIST, { defaultAgent: "claude-code" })).agentId).toBe("claude-code");
    expect(initialPickerState(context(LIST, { defaultAgent: "codex" })).agentId).toBe("otterflo");
  });

  it("opens the N more group that holds the remembered agent", () => {
    const ctx = context(FROM_REGISTRY);
    const hidden = ctx.agents.find((item) => item.kind === "mcp" && item.more)!;
    expect(initialPickerState(ctx, { agentId: hidden.id })).toMatchObject({ agentId: hidden.id, showMoreAssistants: true, showMoreRunners: false });
  });

  it("ignores choices that aren't allowed", () => {
    const ctx = context();
    const state = initialPickerState(ctx);
    expect(pickerReducer(state, { type: "agent", id: "codex" }, ctx)).toBe(state);
    expect(pickerReducer(state, { type: "agent", id: "opencode" }, ctx)).toBe(state);
    expect(pickerReducer(state, { type: "mode", mode: "full_access" }, ctx)).toBe(state);
    expect(pickerReducer(state, { type: "where", where: "runner" }, ctx)).toBe(state);
    expect(pickerReducer(state, { type: "budget", key: "1/1" }, ctx)).toBe(state);
  });
});

describe("Start and Assign", () => {
  it("starts agents that run and assigns assistants", () => {
    const ctx = context();
    const state = initialPickerState(ctx);
    expect(primaryAction(state, ctx.agents)).toEqual({ kind: "start", label: "Start", disabled: false });
    const assistant = pickerReducer(state, { type: "agent", id: "claude" }, ctx);
    expect(primaryAction(assistant, ctx.agents)).toEqual({ kind: "assign", label: "Assign", disabled: false });
    expect(pickerRows(assistant, ctx.agents)).toEqual({ settings: false, model: false, effort: false, where: false, runsOn: false, budget: false });
    expect(startRunInput(assistant, ctx)).toBeNull();
  });

  it("asks where only when the person has a runner to pick, and a model only of agents that offer one", () => {
    const ctx = context();
    const state = initialPickerState(ctx);
    expect(pickerRows(state, ctx.agents)).toEqual({ settings: true, model: true, effort: true, where: false, runsOn: false, budget: true });
    const coding = pickerReducer(state, { type: "agent", id: "claude-code" }, ctx);
    // Members have no runners: their runs go to Otterflo cloud, so there's nothing to ask.
    expect(pickerRows(coding, ctx.agents)).toEqual({ settings: true, model: true, effort: false, where: false, runsOn: false, budget: true });
    expect(pickerRows(coding, ctx.agents, [MAC])).toEqual({ settings: true, model: true, effort: false, where: true, runsOn: false, budget: true });
    expect(pickerRows(state, ctx.agents, [MAC])).toEqual({ settings: true, model: true, effort: true, where: true, runsOn: false, budget: true });
  });

  it("sends the agent, model, budget and mode, and where for coding agents", () => {
    const ctx = context();
    const builtIn = initialPickerState(ctx);
    expect(startRunInput(builtIn, ctx)).toEqual({
      agent: "otterflo",
      model: { provider: "anthropic", id: "claude-sonnet-5-5" },
      budget: { maxCostCents: 500, maxMinutes: 30 },
      // Auto, lowered to this workspace's highest.
      mode: "accept_edits",
    });
    const coding = pickerReducer(builtIn, { type: "agent", id: "claude-code" }, ctx);
    expect(startRunInput(coding, ctx)).toMatchObject({ agent: "claude-code", where: "docker" });
  });

  it("starts an agent that brings its own models without one", () => {
    const list = [...LIST.slice(0, 2), agent("cursor", { name: "Cursor", models: [], personalSignIn: true })];
    const ctx = context(list);
    const state = pickerReducer(initialPickerState(ctx), { type: "agent", id: "cursor" }, ctx);
    expect(state.modelKey).toBeNull();
    expect(primaryAction(state, ctx.agents).disabled).toBe(false);
    expect(pickerRows(state, ctx.agents).model).toBe(false);
    expect(startRunInput(state, ctx)).not.toHaveProperty("model");
  });

  it("can't start or assign without an agent", () => {
    const ctx = context([]);
    const state = initialPickerState(ctx);
    expect(state.agentId).toBeNull();
    expect(primaryAction(state, ctx.agents)).toMatchObject({ kind: "start", disabled: true });
    expect(assignInput(undefined)).toBeNull();
  });
});

describe("modes and budgets", () => {
  it("caps modes at the workspace's highest", () => {
    expect(modeAllowed("accept_edits", "accept_edits")).toBe(true);
    expect(modeAllowed("full_access", "accept_edits")).toBe(false);
    expect(clampMode("full_access", "ask_before_changes")).toBe("ask_before_changes");
    // Auto sits between Accept edits and Full access.
    expect(modeAllowed("auto", "full_access")).toBe(true);
    expect(modeAllowed("auto", "accept_edits")).toBe(false);
    expect(clampMode("auto", "accept_edits")).toBe("accept_edits");
  });

  it("opens in Auto, capped at the workspace's highest", () => {
    expect(initialPickerState(context(LIST, { maxRunMode: "full_access" })).mode).toBe("auto");
    expect(initialPickerState(context()).mode).toBe("accept_edits");
    expect(initialPickerState(context(LIST, { maxRunMode: "ask_before_changes" })).mode).toBe("ask_before_changes");
  });

  it("reads a memory of Ask before changes saved before Auto as the old default, and keeps a choice saved since", () => {
    const ctx = context(LIST, { maxRunMode: "full_access" });
    // Saved when Ask before changes was the default: it was never picked.
    expect(rememberedMode({ mode: "ask_before_changes" })).toBeUndefined();
    expect(initialPickerState(ctx, { mode: "ask_before_changes" }).mode).toBe("auto");
    // Other modes saved then were picked, and stay.
    expect(initialPickerState(ctx, { mode: "accept_edits" }).mode).toBe("accept_edits");
    expect(initialPickerState(ctx, { mode: "full_access" }).mode).toBe("full_access");
    // Picked since: kept.
    expect(rememberedMode({ mode: "ask_before_changes", v: PICKER_MEMORY_VERSION })).toBe("ask_before_changes");
    expect(initialPickerState(ctx, { mode: "ask_before_changes", v: PICKER_MEMORY_VERSION }).mode).toBe("ask_before_changes");
    // A mode this app doesn't know reads as no memory.
    expect(initialPickerState(ctx, { mode: "root" as never, v: PICKER_MEMORY_VERSION }).mode).toBe("auto");
  });

  it("puts the workspace's default budget among the presets", () => {
    const choices = budgetChoices({ maxCostCents: 300, maxMinutes: 20 });
    expect(choices.map((choice) => choice.key)).toContain("300/20");
    expect(choices.find((choice) => choice.key === "300/20")?.label).toBe("Up to $3 · 20 min");
  });
});

describe("where a run goes (W102)", () => {
  const mac = `runner:${MAC.id}` as const;
  const build = `runner:${BUILD.id}` as const;

  it("lists Otterflo cloud first, then the runners, each that can't take the run saying why", () => {
    const ctx = context(LIST, {}, { runners: [MAC, BUILD], providers: OWN_KEYS });
    const state = pickerReducer(initialPickerState(ctx), { type: "agent", id: "claude-code" }, ctx);
    const options = pickerWhereOptions(state, ctx);
    expect(options.map((option) => [option.name, option.reason?.short ?? null])).toEqual([
      ["Otterflo cloud", null],
      ["Alex’s Mac", null],
      ["Build server", "Claude Code isn't on this machine"],
    ]);
  });

  it("sends a runner as runner:<id>, for the built-in agent too, and the cloud as before", () => {
    const ctx = context(LIST, {}, { runners: [MAC], providers: OWN_KEYS });
    const builtIn = initialPickerState(ctx);
    expect(startRunInput(builtIn, ctx)).not.toHaveProperty("where");
    const onMac = pickerReducer(builtIn, { type: "where", where: mac }, ctx);
    expect(onMac.where).toBe(mac);
    expect(startRunInput(onMac, ctx)).toMatchObject({ agent: "otterflo", where: mac });
    const coding = pickerReducer(onMac, { type: "agent", id: "claude-code" }, ctx);
    expect(startRunInput(coding, ctx)).toMatchObject({ agent: "claude-code", where: mac });
    const cloud = pickerReducer(coding, { type: "where", where: "cloud" }, ctx);
    expect(startRunInput(cloud, ctx)).toMatchObject({ agent: "claude-code", where: "docker" });
  });

  it("refuses a runner that can't take the run, and moves off one when the agent changes", () => {
    const ctx = context(LIST, {}, { runners: [MAC, BUILD], providers: OWN_KEYS });
    const coding = pickerReducer(initialPickerState(ctx), { type: "agent", id: "claude-code" }, ctx);
    expect(pickerReducer(coding, { type: "where", where: build }, ctx)).toBe(coding);
    const onMac = pickerReducer(coding, { type: "where", where: mac }, ctx);
    const onBuild = pickerReducer(pickerReducer(onMac, { type: "agent", id: "otterflo" }, ctx), { type: "model", key: "openai/gpt-6" }, ctx);
    expect(pickerReducer(onBuild, { type: "where", where: build }, ctx).where).toBe(build);
    // Back to Claude Code: Build server doesn't have it, so the run goes to the cloud.
    const back = pickerReducer(pickerReducer(onBuild, { type: "where", where: build }, ctx), { type: "agent", id: "claude-code" }, ctx);
    expect(back.where).toBe("docker");
  });

  it("keeps the deployment's included models off runners", () => {
    // The run's model is Anthropic's, and the workspace has no Anthropic key of its own: an included model.
    const ctx = context(LIST, {}, { runners: [BUILD], providers: [{ provider: "anthropic", included: true }] });
    const options = pickerWhereOptions(initialPickerState(ctx), ctx);
    expect(options[1]?.reason?.short).toBe("Included models run only on Otterflo's runners");
    // A runner with a key for the provider takes it, as the API does.
    const withKey = context(LIST, {}, { runners: [MAC], providers: [{ provider: "anthropic", included: true }] });
    expect(pickerWhereOptions(initialPickerState(withKey), withKey)[1]?.reason).toBeNull();
  });

  it("lets an agent only a runner has start there, and opens on the place picked last", () => {
    const opencodeOff = LIST.map((item) =>
      item.id === "opencode"
        ? { ...item, enabled: true, available: false, unavailableReason: "not_installed" as const, models: [GPT], modelProviders: ["openai"] }
        : item,
    );
    const ctx = context(opencodeOff, {}, { runners: [BUILD], providers: OWN_KEYS });
    expect(ctx.agents.find((item) => item.id === "opencode")).toMatchObject({ available: true, reason: null });
    const state = pickerReducer(initialPickerState(ctx), { type: "agent", id: "opencode" }, ctx);
    expect(state.where).toBe(build);
    expect(initialPickerState(ctx, { agentId: "opencode", where: build }).where).toBe(build);
    expect(initialPickerState(context(), { where: build }).where).toBe("docker");
  });
});

describe("effort and Auto in the task picker", () => {
  const AUTO: AgentModel = { id: "auto", name: "Auto", provider: "auto" };
  const withAuto = LIST.map((entry) => (entry.id === "otterflo" ? { ...entry, models: [AUTO, SONNET, OPUS, GPT] } : entry));

  it("names Auto plainly and sends it as a model", () => {
    const ctx = context(withAuto);
    const choices = modelChoices([AUTO, SONNET]);
    expect(choices[0]).toMatchObject({ key: "auto/auto", label: "Auto", detail: "Picks the model" });
    const state = pickerReducer(initialPickerState(ctx), { type: "model", key: "auto/auto" }, ctx);
    expect(startRunInput(state, ctx)).toMatchObject({ agent: "otterflo", model: { provider: "auto", id: "auto" } });
  });

  it("sends an effort picked for the built-in agent, never for a coding agent, and remembers it", () => {
    const ctx = context();
    const state = initialPickerState(ctx);
    expect(state.effort).toBeNull();
    expect(startRunInput(state, ctx)).not.toHaveProperty("effort");
    const ultra = pickerReducer(state, { type: "effort", effort: "ultra" }, ctx);
    expect(startRunInput(ultra, ctx)).toMatchObject({ agent: "otterflo", effort: "ultra" });
    const coding = pickerReducer(ultra, { type: "agent", id: "claude-code" }, ctx);
    expect(startRunInput(coding, ctx)).not.toHaveProperty("effort");
    expect(initialPickerState(ctx, { effort: "xhigh" }).effort).toBe("xhigh");
    expect(initialPickerState(ctx, { effort: "extreme" as never }).effort).toBeNull();
  });
});
