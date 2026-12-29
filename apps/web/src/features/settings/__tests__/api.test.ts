import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { invalidateAgentModels, saveAtOnce, settingsKeys } from "../api";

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

describe("saveAtOnce", () => {
  const queryKey = ["setting"];

  /** A setting on a server that answers when it is told to. */
  function setting() {
    const client = new QueryClient();
    client.setQueryData(queryKey, { mode: "ask", posts: false });
    const waiting: { input: object; answer: (saved: object) => void; refuse: () => void }[] = [];
    const options = saveAtOnce(client, {
      queryKey,
      change: (data: object, input: object) => ({ ...data, ...input }),
      save: (input) =>
        new Promise<object>((resolve, reject) => {
          waiting.push({ input, answer: resolve, refuse: () => reject(new Error("The server had a problem.")) });
        }),
      onSaved: (saved) => client.setQueryData(queryKey, saved),
    });
    const observer = new MutationObserver(client, options);
    return { change: (input: object) => observer.mutate(input).catch(() => "refused"), shown: () => client.getQueryData(queryKey), waiting };
  }
  const soon = () => new Promise((resolve) => setTimeout(resolve, 5));

  it("shows a change before it is saved, and puts back what was there when it is refused", async () => {
    const { change, shown, waiting } = setting();
    const saved = change({ mode: "auto" });
    await soon();
    expect(shown()).toEqual({ mode: "auto", posts: false });
    waiting[0]!.refuse();
    expect(await saved).toBe("refused");
    expect(shown()).toEqual({ mode: "ask", posts: false });
  });

  it("sends quick changes one after the other, and an earlier answer doesn't undo a later one", async () => {
    const { change, shown, waiting } = setting();
    const first = change({ mode: "auto" });
    await soon();
    const second = change({ posts: true });
    await soon();
    expect(shown()).toEqual({ mode: "auto", posts: true });
    expect(waiting.map((each) => each.input)).toEqual([{ mode: "auto" }]);
    waiting[0]!.answer({ mode: "auto", posts: false });
    await first;
    await soon();
    expect(shown()).toEqual({ mode: "auto", posts: true });
    expect(waiting.map((each) => each.input)).toEqual([{ mode: "auto" }, { posts: true }]);
    waiting[1]!.answer({ mode: "auto", posts: true });
    await second;
    expect(shown()).toEqual({ mode: "auto", posts: true });
  });
});
