import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { settingsKeys } from "@/features/settings/api";
import { pickerQueries, taskKeys } from "../queries";

const WORKSPACE = "ws_1";

describe("the agent picker's caches", () => {
  it("are the settings screens' own, so their changes refresh the picker", async () => {
    const queryClient = new QueryClient();
    const queries = Object.values(pickerQueries(WORKSPACE));
    // Any data will do: the test watches whether each cache is marked stale.
    for (const query of queries) queryClient.setQueryData(query.queryKey as readonly unknown[], []);

    // What the settings mutations invalidate: agents turned on or off, providers, defaults.
    await queryClient.invalidateQueries({ queryKey: settingsKeys.agents(WORKSPACE) }, { cancelRefetch: false });
    await queryClient.invalidateQueries({ queryKey: settingsKeys.agentSettings(WORKSPACE) }, { cancelRefetch: false });
    await queryClient.invalidateQueries({ queryKey: settingsKeys.modelProviders(WORKSPACE) }, { cancelRefetch: false });

    for (const query of queries) expect(queryClient.getQueryState(query.queryKey)?.isInvalidated).toBe(true);
  });

  it("read the agents list, not the agent settings' old agents", () => {
    const { agents, settings, providers } = pickerQueries(WORKSPACE);
    expect(agents.queryKey).toEqual(settingsKeys.agents(WORKSPACE));
    expect(settings.queryKey).toEqual(settingsKeys.agentSettings(WORKSPACE));
    expect(providers.queryKey).toEqual(settingsKeys.modelProviders(WORKSPACE));
  });

  it("keep the task keys to tasks and projects", () => {
    expect(Object.keys(taskKeys).sort()).toEqual(["activity", "all", "detail", "list", "lists", "projects"]);
  });
});
