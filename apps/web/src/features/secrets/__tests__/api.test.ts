import { describe, expect, it } from "vitest";
import { createSecretsApi } from "../api";
import { cleanValue, createBody, editBody, emptyForm, formFor } from "../format";
import type { Secret } from "../types";

/** A fake requester that records each call and answers what the test says. */
function recorder(answer: unknown = {}) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const request = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    calls.push(body === undefined ? { method, path } : { method, path, body });
    return answer as T;
  };
  return { calls, api: createSecretsApi(request) };
}

const saved: Secret = {
  id: "secret-1",
  workspaceId: "ws-1",
  name: "STRIPE_SECRET_KEY",
  scope: { kind: "repo", path: "/Development/web", teamId: "team-dev", mountId: "mount-web", repo: "acme/web" },
  uses: ["tasks_that_change_it", "fixing_failed_checks"],
  routines: null,
  createdBy: null,
  updatedBy: null,
  createdAt: "2026-11-26T09:00:00.000Z",
  updatedAt: "2026-11-26T09:00:00.000Z",
  lastUsedAt: null,
};

describe("the secrets API (contracts/secrets.md, Endpoints)", () => {
  it("lists the workspace's secrets and its repos", async () => {
    const { calls, api } = recorder([]);
    await api.list("ws 1");
    await api.repos("ws-1");
    expect(calls).toEqual([
      { method: "GET", path: "/v1/workspaces/ws%201/secrets" },
      { method: "GET", path: "/v1/workspaces/ws-1/plugins/repos" },
    ]);
  });

  it("posts W117b's form", async () => {
    const { calls, api } = recorder(saved);
    const form = { ...emptyForm(), name: "STRIPE_SECRET_KEY", value: "sk_test_4eC39HqLyjWDarjtT1zdp7dc\n", scope: "repo" as const, mountId: "mount-web" };
    await api.create("ws-1", createBody(form));
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/v1/workspaces/ws-1/secrets",
        body: {
          name: "STRIPE_SECRET_KEY",
          value: "sk_test_4eC39HqLyjWDarjtT1zdp7dc",
          scope: { kind: "repo", mountId: "mount-web" },
          uses: ["tasks_that_change_it", "fixing_failed_checks"],
        },
      },
    ]);
  });

  it("replaces a value, changes where it works and which runs use it, and deletes it (W117c)", async () => {
    const { calls, api } = recorder(saved);
    await api.update("ws-1", saved.id, { value: cleanValue("sk_live_51NewValue0000000000\n") });
    await api.update("ws-1", saved.id, editBody({ ...formFor(saved), scope: "folder", folderPath: "/Development" }, saved));
    await api.update("ws-1", saved.id, editBody({ ...formFor(saved), uses: ["routines", "chats"], routineIds: ["routine-1"] }, saved));
    await api.remove("ws-1", saved.id);
    expect(calls).toEqual([
      { method: "PATCH", path: "/v1/workspaces/ws-1/secrets/secret-1", body: { value: "sk_live_51NewValue0000000000" } },
      { method: "PATCH", path: "/v1/workspaces/ws-1/secrets/secret-1", body: { scope: { kind: "folder", path: "/Development" } } },
      { method: "PATCH", path: "/v1/workspaces/ws-1/secrets/secret-1", body: { uses: ["routines", "chats"], routineIds: ["routine-1"] } },
      { method: "DELETE", path: "/v1/workspaces/ws-1/secrets/secret-1" },
    ]);
  });
});
