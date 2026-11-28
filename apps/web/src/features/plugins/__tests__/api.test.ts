import { describe, expect, it } from "vitest";
import { createPluginsApi } from "../api";

/** A fake requester that records each call and answers what the test says. */
function recorder(answer: unknown = {}) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const request = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    calls.push(body === undefined ? { method, path } : { method, path, body });
    return answer as T;
  };
  return { calls, api: createPluginsApi(request) };
}

describe("the Plugins API (contracts/plugins.md)", () => {
  it("reads the grouped list, the catalog and the PrimaryAPI link", async () => {
    const { calls, api } = recorder({ plugins: [{ id: "p1" }] });
    expect(await api.list("ws 1")).toEqual([{ id: "p1" }]);
    await api.catalog("ws-1");
    await api.primaryApi("ws-1");
    expect(calls).toEqual([
      { method: "GET", path: "/v1/workspaces/ws%201/plugins" },
      { method: "GET", path: "/v1/workspaces/ws-1/plugins/catalog" },
      { method: "GET", path: "/v1/workspaces/ws-1/plugins/primaryapi" },
    ]);
  });

  it("saves and removes the workspace's PrimaryAPI key (W124a, W124b)", async () => {
    const { calls, api } = recorder();
    await api.saveKey("ws-1", "pa_live_example");
    await api.removeKey("ws-1");
    expect(calls).toEqual([
      { method: "PUT", path: "/v1/workspaces/ws-1/plugins/primaryapi", body: { key: "pa_live_example" } },
      { method: "DELETE", path: "/v1/workspaces/ws-1/plugins/primaryapi" },
    ]);
  });

  it("starts a connect, reads and cancels its flow, and reconnects (W121a, W121b, W122)", async () => {
    const { calls, api } = recorder();
    await api.connect("ws-1", { provider: "linkedin", owner: "workspace", usedBy: [{ teamId: "t-marketing", folder: null }] });
    await api.flow("flow 1");
    await api.cancelFlow("flow-1");
    await api.reconnect("acc-1");
    expect(calls).toEqual([
      { method: "POST", path: "/v1/workspaces/ws-1/plugins/accounts/connect", body: { provider: "linkedin", owner: "workspace", usedBy: [{ teamId: "t-marketing", folder: null }] } },
      { method: "GET", path: "/v1/plugins/connect-flows/flow%201" },
      { method: "DELETE", path: "/v1/plugins/connect-flows/flow-1" },
      { method: "POST", path: "/v1/plugins/accounts/acc-1/reconnect" },
    ]);
  });

  it("tests and connects an IMAP mailbox with the same form (W123)", async () => {
    const { calls, api } = recorder();
    const form = { owner: "me" as const, email: "sales@acme.example", password: "app-password", imap: { host: "imap.acme.example", port: 993, security: "tls" as const }, dryRun: true };
    await api.imap("ws-1", form);
    await api.test("acc-1");
    expect(calls).toEqual([
      { method: "POST", path: "/v1/workspaces/ws-1/plugins/accounts/imap", body: form },
      { method: "POST", path: "/v1/plugins/accounts/acc-1/test" },
    ]);
  });

  it("reads an account, changes its rules and who uses it, lists its actions and disconnects it (W121c, W122)", async () => {
    const { calls, api } = recorder();
    await api.account("acc-1");
    await api.update("acc-1", { rules: { send: "allowed", draft: null } });
    await api.update("acc-1", { usedBy: [{ teamId: "t-sales", folder: "/Sales/Leads" }] });
    await api.actions("acc-1", { limit: 5 });
    await api.actions("acc-1", { limit: 5, before: "2026-11-28T12:00:00Z" });
    await api.disconnect("acc-1");
    expect(calls).toEqual([
      { method: "GET", path: "/v1/plugins/accounts/acc-1" },
      { method: "PATCH", path: "/v1/plugins/accounts/acc-1", body: { rules: { send: "allowed", draft: null } } },
      { method: "PATCH", path: "/v1/plugins/accounts/acc-1", body: { usedBy: [{ teamId: "t-sales", folder: "/Sales/Leads" }] } },
      { method: "GET", path: "/v1/plugins/accounts/acc-1/actions?limit=5" },
      { method: "GET", path: "/v1/plugins/accounts/acc-1/actions?limit=5&before=2026-11-28T12%3A00%3A00Z" },
      { method: "DELETE", path: "/v1/plugins/accounts/acc-1" },
    ]);
  });
});
