import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_PRESENT_MS, AgentPresenceStore } from "../agent-presence";

const PRICING = "8c2e5a3c-1f2b-4c3d-9e8f-0a1b2c3d4e5f";
const DESIGN = "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091";
const claude = { id: "claude-code", name: "Claude Code" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("agents present", () => {
  it("shows an agent on a file for 30 s after each change it makes there", async () => {
    const store = new AgentPresenceStore();
    store.reportChange({ nodeId: PRICING, nodeKind: "file", by: { userId: "u_jordan", name: "Jordan Carter", agent: claude } });
    expect(store.getSnapshot().byNode.get(PRICING)?.map((each) => each.agent.name)).toEqual(["Claude Code"]);
    await vi.advanceTimersByTimeAsync(AGENT_PRESENT_MS - 1_000);
    store.reportChange({ nodeId: PRICING, nodeKind: "file", by: { userId: "u_jordan", name: "Jordan Carter", agent: claude } });
    await vi.advanceTimersByTimeAsync(AGENT_PRESENT_MS - 1_000);
    expect(store.getSnapshot().byNode.get(PRICING)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(store.getSnapshot().all).toEqual([]);
  });

  it("ignores people's own changes and folders", () => {
    const store = new AgentPresenceStore();
    store.reportChange({ nodeId: PRICING, nodeKind: "file", by: { userId: "u_sam", name: "Sam Taylor", agent: null } });
    store.reportChange({ nodeId: DESIGN, nodeKind: "folder", by: { userId: "u_jordan", name: "Jordan Carter", agent: claude } });
    expect(store.getSnapshot().all).toEqual([]);
  });

  it("keeps an agent on a design while its activity says it's working there", () => {
    const store = new AgentPresenceStore();
    store.setDesign("view-1", DESIGN, [{ agent: claude, person: { id: "u_jordan", name: "Jordan Carter" }, lastAt: Date.now() }]);
    expect(store.getSnapshot().byNode.get(DESIGN)?.[0]).toMatchObject({ agent: claude, userName: "Jordan Carter" });
    store.setDesign("view-1", DESIGN, []);
    expect(store.getSnapshot().all).toEqual([]);
  });
});
