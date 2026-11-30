import { describe, expect, it } from "vitest";
import { createApiClient } from "@/lib/api/client";
import { billingKeys, createBillingApi, LEDGER_PAGE, ledgerQuery } from "../api";

describe("billing's routes (contracts/product-api.md, Billing (hosted))", () => {
  it("calls every route in the spec", async () => {
    const calls: Array<[string, string, unknown, unknown]> = [];
    const billing = createBillingApi(async <T,>(method: string, path: string, body?: unknown, options?: unknown) => {
      calls.push([method, path, body, options]);
      return {} as T;
    });
    await billing.plans();
    await billing.billing("ws 1");
    await billing.checkout("ws 1", { kind: "subscription", plan: "team", interval: "year", seats: 4 });
    await billing.checkout("ws 1", { kind: "credit", blocks: 2 });
    await billing.setPlan("ws 1", "pro", "month");
    await billing.setPlan("ws 1", "free", null);
    await billing.portal("ws 1");
    await billing.topUp("ws 1", 3, "key-1");
    await billing.setAutoTopUp("ws 1", true);
    await billing.ledger("ws 1");
    await billing.ledger("ws 1", { before: "entry 9", limit: 20 });
    await billing.invoices("ws 1");
    await billing.invoices("ws 1", 12);
    await billing.plan("ws 1");
    expect(calls).toEqual([
      ["GET", "/v1/billing/plans", undefined, undefined],
      ["GET", "/v1/workspaces/ws%201/billing", undefined, undefined],
      ["POST", "/v1/workspaces/ws%201/billing/checkout", { kind: "subscription", plan: "team", interval: "year", seats: 4 }, undefined],
      ["POST", "/v1/workspaces/ws%201/billing/checkout", { kind: "credit", blocks: 2 }, undefined],
      ["PUT", "/v1/workspaces/ws%201/billing/plan", { plan: "pro", interval: "month" }, undefined],
      ["PUT", "/v1/workspaces/ws%201/billing/plan", { plan: "free", interval: null }, undefined],
      ["POST", "/v1/workspaces/ws%201/billing/portal", undefined, undefined],
      ["POST", "/v1/workspaces/ws%201/billing/credit/top-ups", { blocks: 3 }, { headers: { "Idempotency-Key": "key-1" } }],
      ["PUT", "/v1/workspaces/ws%201/billing/credit/auto-top-up", { on: true }, undefined],
      ["GET", "/v1/workspaces/ws%201/billing/credit/ledger", undefined, undefined],
      ["GET", "/v1/workspaces/ws%201/billing/credit/ledger?before=entry+9&limit=20", undefined, undefined],
      ["GET", "/v1/workspaces/ws%201/billing/invoices", undefined, undefined],
      ["GET", "/v1/workspaces/ws%201/billing/invoices?limit=12", undefined, undefined],
      ["GET", "/v1/workspaces/ws%201/plan", undefined, undefined],
    ]);
  });

  it("sends the Idempotency-Key header through the app's client", async () => {
    const seen: Array<Record<string, string>> = [];
    const client = createApiClient({
      baseUrl: "https://api.acme.example",
      fetch: async (_input, init) => {
        seen.push(init?.headers as Record<string, string>);
        return new Response(JSON.stringify({ entry: null, credit: null }), { status: 201 });
      },
    });
    const billing = createBillingApi((method, path, body, options) => client.request(method, path, body, options));
    await billing.topUp("ws-1", 1, "key-2");
    expect(seen[0]).toMatchObject({ "Idempotency-Key": "key-2", "Content-Type": "application/json", Accept: "application/json" });
  });

  it("pages the ledger from the newest, by next", () => {
    const options = ledgerQuery("ws-1");
    expect(options.queryKey).toEqual(billingKeys.ledger("ws-1"));
    expect(options.initialPageParam).toBeNull();
    expect(options.getNextPageParam({ entries: [], next: "entry-20" }, [], null, [])).toBe("entry-20");
    expect(options.getNextPageParam({ entries: [], next: null }, [], null, [])).toBeUndefined();
    expect(LEDGER_PAGE).toBeGreaterThan(0);
  });

  it("keeps the workspace's billing under its workspace key, so a cloud change reads it again", () => {
    expect(billingKeys.billing("ws-1")[0]).toBe("workspaces");
    expect(billingKeys.plan("ws-1")).toEqual(["workspaces", "ws-1", "plan"]);
  });
});
