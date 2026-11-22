import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { jsonResponse } from "@/test/fixtures";
import { createApiClient } from "../client";
import { claudeMcpAddCommand, mcpServerUrl } from "../mcp";

function setup(...responses: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  const api = createApiClient({ baseUrl: "http://localhost:4302/", fetch });
  const call = (i = 0) => {
    const [url, init] = fetch.mock.calls[i]!;
    return { url: String(url), init: init!, headers: new Headers(init!.headers) };
  };
  return { api, fetch, call };
}

const me = {
  user: { id: "u_priya", name: "Priya Shah", email: "priya@example.com", image: null },
  workspaces: [{ id: "ws1", name: "Acme", slug: "acme", role: "owner" }],
  activeWorkspaceId: "ws1",
};

describe("product API client", () => {
  it("sends the session cookie and reads JSON", async () => {
    const { api, call } = setup(jsonResponse(me));
    await expect(api.me()).resolves.toEqual(me);
    expect(call().url).toBe("http://localhost:4302/v1/me");
    expect(call().init.credentials).toBe("include");
    expect(call().init.method).toBe("GET");
    expect(call().headers.get("Content-Type")).toBeNull();
  });

  it("sends JSON bodies", async () => {
    const { api, call } = setup(jsonResponse({ id: "ws2", name: "Northwind", slug: "northwind", role: "owner" }, { status: 201 }));
    await api.createWorkspace({ name: "Northwind" });
    expect(call().init.method).toBe("POST");
    expect(call().url).toBe("http://localhost:4302/v1/workspaces");
    expect(call().headers.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(call().init.body as string)).toEqual({ name: "Northwind" });
  });

  it("builds every route from the contract", async () => {
    const ok = () => jsonResponse({});
    const empty = () => new Response(null, { status: 204 });
    const { api, call } = setup(
      ok(), ok(), ok(), ok(), empty(), empty(), ok(), ok(), ok(), ok(), ok(), ok(), ok(), ok(), empty(),
    );
    await api.listMembers("ws1");
    await api.listTeams("ws1");
    await api.createTeam("ws1", { name: "Sales", color: "violet" });
    await api.updateTeam("ws1", "t1", { color: "saffron" });
    await api.addTeamMember("ws1", "t1", "u_sam");
    await api.removeTeamMember("ws1", "t1", "u_sam");
    await api.createStorageToken("ws1");
    await api.listChats("ws1");
    await api.createChat("ws1", { title: "Churn" });
    await api.getChat("c1");
    await api.listMessages("c1");
    await api.postMessage("c1", { content: "Hi", attachments: [{ nodeId: "plan" }] });
    await api.listApiKeys("ws1");
    await api.createApiKey("ws1", { name: "Claude Code" });
    await api.deleteApiKey("ws1", "k1");

    const routes = Array.from({ length: 15 }, (_, i) => `${call(i).init.method} ${call(i).url.replace("http://localhost:4302", "")}`);
    expect(routes).toEqual([
      "GET /v1/workspaces/ws1/members",
      "GET /v1/workspaces/ws1/teams",
      "POST /v1/workspaces/ws1/teams",
      "PATCH /v1/workspaces/ws1/teams/t1",
      "POST /v1/workspaces/ws1/teams/t1/members",
      "DELETE /v1/workspaces/ws1/teams/t1/members/u_sam",
      "POST /v1/workspaces/ws1/storage-token",
      "GET /v1/workspaces/ws1/chats",
      "POST /v1/workspaces/ws1/chats",
      "GET /v1/chats/c1",
      "GET /v1/chats/c1/messages",
      "POST /v1/chats/c1/messages",
      "GET /v1/workspaces/ws1/api-keys",
      "POST /v1/workspaces/ws1/api-keys",
      "DELETE /v1/workspaces/ws1/api-keys/k1",
    ]);
    expect(JSON.parse(call(4).init.body as string)).toEqual({ userId: "u_sam" });
    expect(JSON.parse(call(11).init.body as string)).toEqual({ content: "Hi", attachments: [{ nodeId: "plan" }] });
  });

  it("throws the contract's error code and message", async () => {
    const { api } = setup(
      jsonResponse({ error: { code: "forbidden", message: "Only owners and admins can create teams." } }, { status: 403 }),
    );
    const error = await api.createTeam("ws1", { name: "Ops", color: "red" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      service: "api",
      status: 403,
      code: "forbidden",
      message: "Only owners and admins can create teams.",
    });
  });

  it("derives a code from the status when the body has none", async () => {
    const { api } = setup(new Response("", { status: 401 }));
    await expect(api.me()).rejects.toMatchObject({ status: 401, code: "unauthorized" });
  });

  it("reports an unreachable API as a network error", async () => {
    const { api, fetch } = setup();
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(api.me()).rejects.toMatchObject({ status: 0, code: "network_error", service: "api" });
  });

  it("encodes ids in paths", async () => {
    const { api, call } = setup(jsonResponse({}));
    await api.getChat("a/b c");
    expect(call().url).toBe("http://localhost:4302/v1/chats/a%2Fb%20c");
  });
});

describe("MCP connect command", () => {
  it("points Claude Code at the API's MCP endpoint with the key", () => {
    expect(mcpServerUrl("http://api.otterflo.localhost:4300/")).toBe("http://api.otterflo.localhost:4300/mcp");
    expect(claudeMcpAddCommand("http://api.otterflo.localhost:4300", "ofk_123")).toBe(
      'claude mcp add --transport http otterflo http://api.otterflo.localhost:4300/mcp --header "Authorization: Bearer ofk_123"',
    );
  });
});
