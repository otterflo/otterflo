import { describe, expect, it } from "vitest";
import {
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
  primaryAction,
  startRunInput,
  type PickerContext,
} from "../picker-state";
import type { AgentSettings, ModelProvider } from "../types";

const settings: AgentSettings = {
  defaultAgent: null,
  defaultModel: { provider: "anthropic", id: "claude-sonnet-5-5" },
  defaultBudget: { maxCostCents: 500, maxMinutes: 30 },
  maxRunMode: "accept_edits",
  agents: [
    { id: "otterflo", name: "Otterflo", harness: "otterflo", builtIn: true, enabled: true },
    { id: "claude-code", name: "Claude Code", harness: "claude-code", builtIn: false, enabled: true },
    { id: "codex", name: "Codex", harness: "codex", builtIn: false, enabled: false },
    { id: "brand-new", name: "Brand new", harness: "brand-new", builtIn: false, enabled: true },
  ],
};

const providers: ModelProvider[] = [
  {
    id: "p1",
    provider: "anthropic",
    label: "Anthropic",
    baseUrl: null,
    models: ["claude-sonnet-5-5", "claude-opus-5-5"],
    isDefault: true,
    hasKey: true,
    createdAt: "2026-11-20T09:00:00.000Z",
  },
];

function context(overrides: Partial<AgentSettings> = {}): PickerContext {
  const merged = { ...settings, ...overrides };
  const { runners, assistants } = pickerAgents(merged);
  return {
    agents: [...runners, ...assistants],
    models: modelChoices(providers, merged.defaultModel),
    budgets: budgetChoices(merged.defaultBudget),
    maxRunMode: merged.maxRunMode,
    defaultAgent: merged.defaultAgent,
    defaultBudgetKey: budgetKey(merged.defaultBudget),
  };
}

describe("the agent picker", () => {
  it("shows every catalog agent, disabled with a reason when this server can't run it", () => {
    const { runners, assistants } = pickerAgents(settings);
    const byId = new Map(runners.map((agent) => [agent.id, agent]));
    expect(byId.get("otterflo")).toMatchObject({ available: true, reason: null, kind: "builtin" });
    expect(byId.get("claude-code")).toMatchObject({ available: true, reason: null });
    expect(byId.get("codex")).toMatchObject({ available: false, reason: "Not set up on this server" });
    expect(byId.get("muse-code")).toMatchObject({ available: false, reason: "Not available yet" });
    // A registry agent the catalog doesn't know yet still shows.
    expect(byId.get("brand-new")).toMatchObject({ available: true, name: "Brand new" });
    expect(assistants.every((agent) => agent.kind === "assistant" && agent.available)).toBe(true);
  });

  it("opens on the built-in agent, the default model and the workspace's budget", () => {
    const state = initialPickerState(context());
    expect(state).toMatchObject({
      agentId: "otterflo",
      modelKey: "anthropic/claude-sonnet-5-5",
      mode: "ask_before_changes",
      budgetKey: "500/30",
      where: "docker",
    });
  });

  it("prefers the workspace default agent, then what was picked last", () => {
    expect(initialPickerState(context({ defaultAgent: "claude-code" })).agentId).toBe("claude-code");
    expect(initialPickerState(context({ defaultAgent: "codex" })).agentId).toBe("otterflo");
    expect(initialPickerState(context(), { agentId: "chatgpt" }).agentId).toBe("chatgpt");
    expect(initialPickerState(context(), { agentId: "codex" }).agentId).toBe("otterflo");
  });

  it("keeps the mode within the workspace's cap", () => {
    expect(modeAllowed("accept_edits", "accept_edits")).toBe(true);
    expect(modeAllowed("full_access", "accept_edits")).toBe(false);
    expect(clampMode("full_access", "ask_before_changes")).toBe("ask_before_changes");

    const ctx = context();
    const state = initialPickerState(ctx, { mode: "full_access" });
    expect(state.mode).toBe("accept_edits");
    expect(pickerReducer(state, { type: "mode", mode: "full_access" }, ctx)).toBe(state);
    expect(pickerReducer(state, { type: "mode", mode: "ask_before_changes" }, ctx).mode).toBe("ask_before_changes");
  });

  it("refuses agents that can't run here", () => {
    const ctx = context();
    const state = initialPickerState(ctx);
    expect(pickerReducer(state, { type: "agent", id: "codex" }, ctx)).toBe(state);
    expect(pickerReducer(state, { type: "agent", id: "claude-code" }, ctx).agentId).toBe("claude-code");
  });

  it("starts agents Otterflo runs and assigns assistants that work over MCP", () => {
    const ctx = context();
    const start = initialPickerState(ctx);
    expect(primaryAction(start, ctx.agents)).toEqual({ kind: "start", label: "Start", disabled: false });
    expect(pickerRows(start, ctx.agents)).toEqual({ settings: true, where: false });

    const coding = pickerReducer(start, { type: "agent", id: "claude-code" }, ctx);
    expect(pickerRows(coding, ctx.agents)).toEqual({ settings: true, where: true });

    const assign = pickerReducer(start, { type: "agent", id: "chatgpt" }, ctx);
    expect(primaryAction(assign, ctx.agents)).toEqual({ kind: "assign", label: "Assign", disabled: false });
    expect(pickerRows(assign, ctx.agents)).toEqual({ settings: false, where: false });
    expect(startRunInput(assign, ctx)).toBeNull();
  });

  it("builds the run: no place for the built-in agent, a place for coding agents", () => {
    const ctx = context();
    const builtIn = pickerReducer(initialPickerState(ctx), { type: "budget", key: "1000/60" }, ctx);
    expect(startRunInput(builtIn, ctx)).toEqual({
      agent: "otterflo",
      model: { provider: "anthropic", id: "claude-sonnet-5-5" },
      budget: { maxCostCents: 1000, maxMinutes: 60 },
      mode: "ask_before_changes",
    });

    const coding = pickerReducer(builtIn, { type: "agent", id: "claude-code" }, ctx);
    expect(startRunInput(coding, ctx)).toMatchObject({ agent: "claude-code", where: "docker" });
    // Runners and desktops aren't listed by the API yet, so they can't be picked.
    expect(pickerReducer(coding, { type: "where", where: "runner" }, ctx)).toBe(coding);
  });

  it("can't start without an agent the server runs", () => {
    const ctx = context({ agents: [{ id: "otterflo", name: "Otterflo", harness: "otterflo", builtIn: true, enabled: false }] });
    const state = initialPickerState(ctx);
    expect(state.agentId).toBeNull();
    expect(primaryAction(state, ctx.agents).disabled).toBe(true);
    expect(startRunInput(state, ctx)).toBeNull();
  });

  it("lists models with the default first and finds agents by name", () => {
    const models = modelChoices(providers, { provider: "anthropic", id: "claude-opus-5-5" });
    expect(models.map((model) => `${model.label} · ${model.detail}`)).toEqual(["Opus 5.5 · Anthropic · default", "Sonnet 5.5 · Anthropic"]);
    expect(modelChoices([], settings.defaultModel)).toEqual([
      { key: "anthropic/claude-sonnet-5-5", provider: "anthropic", id: "claude-sonnet-5-5", label: "Sonnet 5.5", detail: "Workspace default" },
    ]);
    const { runners } = pickerAgents(settings);
    expect(filterAgents(runners, " OPEN").map((agent) => agent.id)).toEqual(["opencode", "openclaw"]);
    expect(filterAgents(runners, "").length).toBe(runners.length);
  });
});
