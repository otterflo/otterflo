import { describe, expect, it, vi } from "vitest";
import { createMcpServersApi } from "../api";
import { SERVERS } from "./fixtures";

const requester = (answer: unknown = {}) => vi.fn(async () => answer) as unknown as Parameters<typeof createMcpServersApi>[0] & ReturnType<typeof vi.fn>;

describe("the custom plugins' client", () => {
  it("sends each route the contract names", async () => {
    const request = requester();
    const client = createMcpServersApi(request);
    await client.check("ws-1", { url: " https://mcp.acmecrm.example/mcp ", auth: "key", key: "k-1" });
    await client.add("ws-1", { url: "https://mcp.acmecrm.example/mcp", name: "Acme CRM", auth: "oauth", sharing: "each_person", usedBy: [{ teamId: "t-1", folder: null }] });
    await client.page("s 1");
    await client.update("s-1", { toolRules: { get_deal: "ask" } });
    await client.remove("s-1");
    await client.connect("s-1");
    await client.connect("s-1", "k-2");
    await client.refresh("s-1");
    await client.review("s-1", { create_invoice: "ask" });
    expect(request.mock.calls).toEqual([
      ["POST", "/v1/workspaces/ws-1/mcp-servers/check", { url: "https://mcp.acmecrm.example/mcp", auth: "key", key: "k-1" }],
      ["POST", "/v1/workspaces/ws-1/mcp-servers", { url: "https://mcp.acmecrm.example/mcp", name: "Acme CRM", auth: "oauth", sharing: "each_person", usedBy: [{ teamId: "t-1", folder: null }] }],
      ["GET", "/v1/mcp-servers/s%201"],
      ["PATCH", "/v1/mcp-servers/s-1", { toolRules: { get_deal: "ask" } }],
      ["DELETE", "/v1/mcp-servers/s-1"],
      ["POST", "/v1/mcp-servers/s-1/connect", {}],
      ["POST", "/v1/mcp-servers/s-1/connect", { key: "k-2" }],
      ["POST", "/v1/mcp-servers/s-1/refresh"],
      ["POST", "/v1/mcp-servers/s-1/tools/review", { tools: { create_invoice: "ask" } }],
    ]);
  });

  it("reads the list bare or wrapped", async () => {
    expect(await createMcpServersApi(requester(SERVERS)).list("ws-1")).toEqual(SERVERS);
    expect(await createMcpServersApi(requester({ servers: SERVERS })).list("ws-1")).toEqual(SERVERS);
  });

  it("reads the policy's mode, and takes Any when the server won't say", async () => {
    expect(await createMcpServersApi(requester({ mode: "approved", apps: [] })).policyMode("ws-1")).toBe("approved");
    expect(await createMcpServersApi(requester({ mode: "any" })).policyMode("ws-1")).toBe("any");
    const failing = vi.fn(async () => {
      throw new Error("not found");
    }) as unknown as Parameters<typeof createMcpServersApi>[0];
    expect(await createMcpServersApi(failing).policyMode("ws-1")).toBe("any");
  });
});
