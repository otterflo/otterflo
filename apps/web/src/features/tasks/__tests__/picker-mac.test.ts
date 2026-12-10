import { describe, expect, it } from "vitest";
import type { AgentEntry, AgentModel } from "@/lib/agents";
import type { Runner } from "@/features/runners/types";
import {
  budgetChoices,
  budgetKey,
  initialPickerState,
  pickerAgents,
  pickerReducer,
  pickerRows,
  pickerWhereOptions,
  primaryAction,
  startRunInput,
  type PickerContext,
} from "../picker-state";

/*
 * The task's Start menu with the person's own Mac (W119): "Runs on: Otterflo cloud | Alex's Mac",
 * for Claude Code only, with no model or budget on the Mac.
 */

const SONNET: AgentModel = { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", provider: "anthropic" };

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

const LIST: AgentEntry[] = [
  agent("otterflo", { name: "Otterflo", kind: "builtin", builtIn: true, logo: null }),
  agent("claude-code", { name: "Claude Code" }),
  agent("opencode", { name: "OpenCode" }),
];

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

function context(list: readonly AgentEntry[] = LIST, macs: Runner[] = [mac()], runners: Runner[] = []): PickerContext {
  const defaultBudget = { maxCostCents: 500, maxMinutes: 30 };
  const picked = pickerAgents(list, { defaultModel: { provider: "anthropic", id: "claude-sonnet-5-5" } }, runners, macs);
  return {
    agents: [...picked.runners, ...picked.assistants],
    budgets: budgetChoices(defaultBudget),
    maxRunMode: "full_access",
    defaultAgent: "claude-code",
    defaultBudgetKey: budgetKey(defaultBudget),
    runners,
    macs,
    providers: [{ provider: "anthropic" }],
  };
}

describe("Runs on: Otterflo cloud | Alex's Mac (W119)", () => {
  it("offers the Mac for Claude Code, and starts there with no model or budget", () => {
    const ctx = context();
    const state = initialPickerState(ctx);
    expect(state.agentId).toBe("claude-code");
    expect(pickerWhereOptions(state, ctx).map((option) => option.where)).toEqual(["cloud", "mac:mac-1"]);
    expect(pickerRows(state, ctx.agents, ctx.runners, ctx.macs)).toEqual({ settings: true, model: true, effort: false, where: false, runsOn: true, budget: true });

    const onMac = pickerReducer(state, { type: "where", where: "mac:mac-1" }, ctx);
    expect(onMac.where).toBe("mac:mac-1");
    expect(pickerRows(onMac, ctx.agents, ctx.runners, ctx.macs)).toEqual({ settings: true, model: false, effort: false, where: false, runsOn: true, budget: false });
    expect(startRunInput(onMac, ctx)).toEqual({ agent: "claude-code", where: "mac:mac-1", mode: "auto" });
    expect(primaryAction(onMac, ctx.agents)).toEqual({ kind: "start", label: "Start", disabled: false });
  });

  it("goes back to the cloud for another agent, and leaves Runs on out", () => {
    const ctx = context();
    const onMac = pickerReducer(initialPickerState(ctx), { type: "where", where: "mac:mac-1" }, ctx);
    const opencode = pickerReducer(onMac, { type: "agent", id: "opencode" }, ctx);
    expect(opencode.where).toBe("docker");
    expect(pickerRows(opencode, ctx.agents, ctx.runners, ctx.macs).runsOn).toBe(false);
    expect(pickerWhereOptions(opencode, ctx).map((option) => option.where)).toEqual(["cloud"]);
  });

  it("refuses an asleep Mac and opens on the cloud", () => {
    const ctx = context(LIST, [mac({ status: "offline" })]);
    const state = initialPickerState(ctx, { agentId: "claude-code", where: "mac:mac-1" });
    expect(state.where).toBe("docker");
    expect(pickerReducer(state, { type: "where", where: "mac:mac-1" }, ctx).where).toBe("docker");
  });

  it("opens on the Mac picked last while it is awake", () => {
    const ctx = context();
    expect(initialPickerState(ctx, { agentId: "claude-code", where: "mac:mac-1" }).where).toBe("mac:mac-1");
  });

  it("lets Claude Code start on the Mac when the cloud can't run it", () => {
    const list = LIST.map((item) => (item.id === "claude-code" ? { ...item, available: false, unavailableReason: "not_installed" as const } : item));
    const ctx = context(list);
    expect(ctx.agents.find((item) => item.id === "claude-code")).toMatchObject({ available: true, reason: null });
    expect(context(list, []).agents.find((item) => item.id === "claude-code")?.available).toBe(false);
  });

  it("uses W102's list instead when the person also has workspace runners", () => {
    const build = mac({ id: "build", name: "Build server", serves: { agents: ["claude-code"], models: ["anthropic"], sandbox: true, sources: [] }, person: null });
    const ctx = context(LIST, [mac()], [build]);
    const state = initialPickerState(ctx);
    expect(pickerRows(state, ctx.agents, ctx.runners, ctx.macs)).toMatchObject({ where: true, runsOn: false });
    expect(pickerWhereOptions(state, ctx).map((option) => option.where)).toEqual(["cloud", "mac:mac-1", "runner:build"]);
  });
});
