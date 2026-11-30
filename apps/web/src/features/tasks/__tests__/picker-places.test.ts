import { describe, expect, it } from "vitest";
import type { AgentEntry, AgentModel } from "@/lib/agents";
import { placeChoices } from "@/features/run-locations/choices";
import type { Place, RunOrder } from "@/features/run-locations/types";
import { budgetChoices, budgetKey, initialPickerState, pickerAgents, pickerPlace, pickerReducer, pickerRows, startRunInput, type PickerContext } from "../picker-state";

/*
 * The task's Start menu with run locations (contracts/run-locations.md, "The run picker"):
 * Automatic first, then each of the agent's places. A Mac, the person's server and their cloud
 * machine run on the person's own plan (no model, no budget); a server without places keeps the
 * runners and Macs (picker-state.test.ts, picker-mac.test.ts).
 */

const SONNET: AgentModel = { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", provider: "anthropic" };
const MAC = "mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11";
const SERVER = "server:4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22";
const RUNNER = "runner:5b2e0c74-8f3a-4c0a-9c5e-4c1a9b3d2e33";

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

const LIST: AgentEntry[] = [agent("otterflo", { name: "Otterflo", kind: "builtin", builtIn: true, logo: null }), agent("claude-code", { name: "Claude Code" })];

const place = (where: string, kind: Place["kind"], name: string, state: Place["state"] = "ready"): Place => ({
  where,
  kind,
  name,
  billing: kind === "mac" || kind === "server" || kind === "machine" ? { model: "plan", compute: kind === "machine" ? "otterflo" : "own" } : { model: "keys", compute: kind === "cloud" ? "otterflo" : "own" },
  state,
  agents: ["claude-code"],
  reason: state === "ready" ? null : `${name} can't take it now.`,
});

const PLACES = [
  place(MAC, "mac", "Alex's MacBook Pro", "asleep"),
  place(SERVER, "server", "alex-server"),
  place(RUNNER, "runner", "Acme build box", "off"),
  place("cloud", "cloud", "Otterflo cloud"),
];

const order = (...wheres: string[]): RunOrder => ({
  order: wheres.map((where) => PLACES.find((one) => one.where === where)!),
  whenItCosts: "wait",
  whenAway: "move",
  moveAfterSeconds: 120,
});

function context(places: Place[] | null = PLACES, runOrder: RunOrder = order(MAC, SERVER, "cloud")): PickerContext {
  const defaultBudget = { maxCostCents: 500, maxMinutes: 30 };
  const picked = pickerAgents(LIST, { defaultModel: { provider: "anthropic", id: "claude-sonnet-5-5" } });
  return {
    agents: [...picked.runners, ...picked.assistants],
    budgets: budgetChoices(defaultBudget),
    maxRunMode: "full_access",
    defaultAgent: "claude-code",
    defaultBudgetKey: budgetKey(defaultBudget),
    runners: [],
    macs: [],
    providers: [{ provider: "anthropic" }],
    places: places ? placeChoices(places, runOrder) : null,
  };
}

describe("Where, with run locations", () => {
  it("opens on Automatic once the order holds more than Otterflo cloud, and starts with where: auto", () => {
    const ctx = context();
    const state = initialPickerState(ctx);
    expect(pickerPlace(state, ctx)).toBe("auto");
    expect(pickerRows(state, ctx.agents, [], [], ctx.places)).toMatchObject({ where: true, runsOn: false, model: true, budget: true });
    expect(startRunInput(state, ctx)).toMatchObject({ agent: "claude-code", where: "auto", model: { provider: "anthropic", id: "claude-sonnet-5-5" }, budget: { maxCostCents: 500 } });
  });

  it("runs on the person's own plan on their server: no model, no budget", () => {
    const ctx = context();
    const state = pickerReducer(initialPickerState(ctx), { type: "where", where: SERVER }, ctx);
    expect(pickerPlace(state, ctx)).toBe(SERVER);
    expect(pickerRows(state, ctx.agents, [], [], ctx.places)).toMatchObject({ model: false, budget: false });
    expect(startRunInput(state, ctx)).toEqual({ agent: "claude-code", where: SERVER, mode: "ask_before_changes" });
  });

  it("lets a person pick an away Mac, where the run waits, but not a place turned off", () => {
    const ctx = context();
    const start = initialPickerState(ctx);
    expect(pickerPlace(pickerReducer(start, { type: "where", where: MAC }, ctx), ctx)).toBe(MAC);
    expect(pickerReducer(start, { type: "where", where: RUNNER }, ctx)).toBe(start);
  });

  it("keeps a place picked last time, and sends Otterflo cloud as before", () => {
    const ctx = context();
    expect(pickerPlace(initialPickerState(ctx, { where: SERVER }), ctx)).toBe(SERVER);
    const cloud = pickerReducer(initialPickerState(ctx), { type: "where", where: "cloud" }, ctx);
    expect(pickerPlace(cloud, ctx)).toBe("cloud");
    expect(startRunInput(cloud, ctx)).toMatchObject({ agent: "claude-code", where: "docker" });
  });

  it("shows no list when Otterflo cloud is the only place, and starts there", () => {
    const ctx = context([place("cloud", "cloud", "Otterflo cloud")], order("cloud"));
    const state = initialPickerState(ctx);
    expect(pickerRows(state, ctx.agents, [], [], ctx.places)).toMatchObject({ where: false, runsOn: false, model: true });
    expect(pickerReducer(state, { type: "where", where: "auto" }, ctx)).toBe(state);
    expect(startRunInput(state, ctx)?.where).toBe("docker");
  });

  it("takes a person's cloud machine as one more place on their own plan", () => {
    const machine = place("machine", "machine", "Your cloud machine");
    const ctx = context([...PLACES, machine], { ...order("cloud"), order: [machine, PLACES[3]!] });
    const state = pickerReducer(initialPickerState(ctx), { type: "where", where: "machine" }, ctx);
    expect(startRunInput(state, ctx)).toEqual({ agent: "claude-code", where: "machine", mode: "ask_before_changes" });
  });

  it("keeps the runners and Macs on a server without places", () => {
    const ctx = context(null);
    const state = initialPickerState(ctx, { where: SERVER });
    expect(pickerPlace(state, ctx)).toBeNull();
    expect(startRunInput(state, ctx)?.where).toBe("docker");
  });
});
