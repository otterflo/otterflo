import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { invalidateAgentModels, settingsKeys } from "../api";

const WORKSPACE = "ws_1";

function seeded() {
  const queryClient = new QueryClient();
  queryClient.setQueryData(settingsKeys.agents(WORKSPACE), []);
  queryClient.setQueryData(settingsKeys.modelProviders(WORKSPACE), []);
  queryClient.setQueryData(settingsKeys.agentSettings(WORKSPACE), {});
  queryClient.setQueryData(settingsKeys.toolRules(WORKSPACE), {});
  return queryClient;
}

const stale = (queryClient: QueryClient, key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated;

describe("invalidateAgentModels", () => {
  it("marks the agents list stale when a provider changes, since each agent's models come from the providers", () => {
    const queryClient = seeded();
    invalidateAgentModels(queryClient, WORKSPACE);
    expect(stale(queryClient, settingsKeys.agents(WORKSPACE))).toBe(true);
    expect(stale(queryClient, settingsKeys.modelProviders(WORKSPACE))).toBe(true);
    expect(stale(queryClient, settingsKeys.agentSettings(WORKSPACE))).toBe(true);
    expect(stale(queryClient, settingsKeys.toolRules(WORKSPACE))).toBe(false);
  });

  it("keeps the defaults the caller just wrote, but still refreshes the agents and providers", () => {
    const queryClient = seeded();
    invalidateAgentModels(queryClient, WORKSPACE, { settings: false });
    expect(stale(queryClient, settingsKeys.agents(WORKSPACE))).toBe(true);
    expect(stale(queryClient, settingsKeys.modelProviders(WORKSPACE))).toBe(true);
    expect(stale(queryClient, settingsKeys.agentSettings(WORKSPACE))).toBe(false);
  });

  it("leaves other workspaces alone", () => {
    const queryClient = seeded();
    queryClient.setQueryData(settingsKeys.agents("ws_2"), []);
    invalidateAgentModels(queryClient, WORKSPACE);
    expect(stale(queryClient, settingsKeys.agents("ws_2"))).toBe(false);
  });
});
