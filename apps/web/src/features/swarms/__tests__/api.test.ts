import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/http/errors";
import { LEAD_HELPERS, WORKING } from "../fixtures";
import { swarmsApi } from "../api";

vi.mock("@/lib/api", () => ({ api: { request: vi.fn() } }));

const request = vi.mocked(api.request);
const error = (status: number, code: string) => new ApiError("api", status, code, code);

describe("the agents API, before and after it ships", () => {
  beforeEach(() => request.mockReset());

  it("reads a lead's agents", async () => {
    request.mockResolvedValueOnce({ swarm: LEAD_HELPERS.swarm, helpers: [WORKING] });
    const listed = await swarmsApi.runHelpers("run-lead");
    expect(request).toHaveBeenCalledWith("GET", "/v1/runs/run-lead/helpers");
    expect(listed.helpers.map((row) => ("hidden" in row ? row.key : row.helper))).toEqual(["DEV-13"]);
  });

  it("reads a server without the route, or a run the reader can't see, as no agents", async () => {
    request.mockRejectedValueOnce(error(404, "not_found"));
    expect(await swarmsApi.runHelpers("run-1")).toEqual({ swarm: null, helpers: [] });
    request.mockRejectedValueOnce(error(403, "forbidden"));
    expect(await swarmsApi.runHelpers("run-1")).toEqual({ swarm: null, helpers: [] });
    // A server whose supervisor isn't built yet answers 503 `unavailable`.
    request.mockRejectedValueOnce(error(503, "unavailable"));
    expect(await swarmsApi.runHelpers("run-1")).toEqual({ swarm: null, helpers: [] });
    request.mockRejectedValueOnce(error(500, "server_error"));
    await expect(swarmsApi.runHelpers("run-1")).rejects.toThrow();
  });

  it("reads In flight, or null on a server without it", async () => {
    request.mockRejectedValueOnce(error(404, "not_found"));
    expect(await swarmsApi.inFlight("ws-acme")).toBeNull();
    request.mockResolvedValueOnce({ cards: [], leads: [], pullRequests: [], runs: [] });
    expect(await swarmsApi.inFlight("ws-acme")).toEqual({ cards: [], leads: [], pullRequests: [], runs: [] });
    expect(request).toHaveBeenLastCalledWith("GET", "/v1/workspaces/ws-acme/in-flight");
  });

  it("lists a task lead's agents' tasks, and none where the filter isn't known", async () => {
    request.mockResolvedValueOnce([{ id: "DEV-13", parent: { id: "DEV-12", title: "x" } }, { id: "DEV-2", parent: null }]);
    expect((await swarmsApi.tasksOf("ws-acme", "DEV-12")).map((task) => task.id)).toEqual(["DEV-13"]);
    expect(request).toHaveBeenLastCalledWith("GET", "/v1/workspaces/ws-acme/tasks?parent=DEV-12");
    request.mockRejectedValueOnce(error(400, "invalid"));
    expect(await swarmsApi.tasksOf("ws-acme", "DEV-12")).toEqual([]);
  });

  it("keeps or rewinds every file of a lead and its agents", async () => {
    request.mockResolvedValueOnce({ files: [{ path: "/a.md", nodeId: "n1", runId: "r1", decision: "keep", result: "kept" }, { path: "/b.md", result: "elsewhere" }], tasks: [{ id: "DEV-13", status: "done" }] });
    const result = await swarmsApi.reviewAll({ runId: "run-lead" }, "keep");
    expect(request).toHaveBeenCalledWith("POST", "/v1/runs/run-lead/review-all", { decision: "keep" });
    expect(result).toEqual({ files: [{ path: "/a.md", nodeId: "n1", runId: "r1", decision: "keep", result: "kept" }], tasks: [{ id: "DEV-13", status: "done" }] });
    request.mockResolvedValueOnce({ files: [], tasks: [] });
    await swarmsApi.reviewAll({ swarmId: "swarm-1" }, "rewind");
    expect(request).toHaveBeenLastCalledWith("POST", "/v1/swarms/swarm-1/review-all", { decision: "rewind" });
  });

  it("stops a lead with its agents, or a swarm's agents alone", async () => {
    request.mockResolvedValueOnce({ helpersStopping: 3 });
    expect(await swarmsApi.stopRun("run-lead")).toEqual({ helpersStopping: 3 });
    expect(request).toHaveBeenLastCalledWith("POST", "/v1/runs/run-lead/stop");
    request.mockResolvedValueOnce(undefined);
    expect(await swarmsApi.stopSwarm("swarm-1")).toEqual({ helpersStopping: 0 });
    expect(request).toHaveBeenLastCalledWith("POST", "/v1/swarms/swarm-1/stop");
  });

  it("changes the workspace's limits through the agent settings", async () => {
    request.mockResolvedValueOnce({});
    await swarmsApi.setHelpersSettings("ws-acme", { maxAtOnce: 6, routines: { maxPerLead: 2 } });
    expect(request).toHaveBeenLastCalledWith("PATCH", "/v1/workspaces/ws-acme/agent-settings", { helpers: { maxAtOnce: 6, routines: { maxPerLead: 2 } } });
  });
});
