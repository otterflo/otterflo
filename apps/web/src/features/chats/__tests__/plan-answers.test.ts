import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { chatsApi } from "../api";
import { planAnswerBody, type PlanAnswerBody } from "../plan-text";
import type { Approval } from "../run-types";
import { RunsStore, type RunsStoreApi } from "../runs-store";

vi.mock("@/lib/api", () => ({ api: { request: vi.fn() } }));

/*
 * The plan card's three answers as they reach `POST /v1/approvals/:id` (contracts/agent-runs.md,
 * "Plan first"): Approve plan, Change plan with what to change, and Cancel, which ends the run.
 */

const request = vi.mocked(api.request);
const ALEX = { userId: "u-alex", name: "Alex Morgan" };

const answered = (patch: Partial<Approval>): Approval => ({
  id: "ap-plan",
  runId: "run-1",
  tool: "propose_plan",
  title: "Approve the plan",
  details: "",
  input: {},
  requestedFor: ALEX,
  createdAt: "2026-12-09T10:00:00.000Z",
  status: "allowed",
  decision: "allow_once",
  message: null,
  decidedAt: "2026-12-09T10:01:00.000Z",
  expiresAt: null,
  ...patch,
});

/** Sends an answer the way the card does: the body's decision, its message, and Cancel as an option. */
async function send(body: PlanAnswerBody) {
  await chatsApi.decideApproval("ap-plan", body.decision, "message" in body ? body.message : undefined, undefined, "cancel" in body ? { cancel: true } : undefined);
  return request.mock.lastCall;
}

describe("a plan card's answers, on the wire", () => {
  beforeEach(() => request.mockReset().mockResolvedValue(answered({})));

  it("Approve plan allows it once", async () => {
    expect(await send(planAnswerBody("approve")!)).toEqual(["POST", "/v1/approvals/ap-plan", { decision: "allow_once" }]);
  });

  it("Change plan denies it with what to change", async () => {
    expect(await send(planAnswerBody("change", " Keep the old menu link too ")!)).toEqual([
      "POST",
      "/v1/approvals/ap-plan",
      { decision: "deny", message: "Keep the old menu link too" },
    ]);
  });

  it("Cancel denies it and ends the run", async () => {
    expect(await send(planAnswerBody("cancel")!)).toEqual(["POST", "/v1/approvals/ap-plan", { decision: "deny", cancel: true }]);
  });

  it("leaves cancel out of every other answer", async () => {
    await chatsApi.decideApproval("ap-1", "deny", "Not now");
    expect(request).toHaveBeenLastCalledWith("POST", "/v1/approvals/ap-1", { decision: "deny", message: "Not now" });
  });
});

describe("the runs store", () => {
  it("passes Cancel on to the API, and the card settles", async () => {
    const decideApproval = vi.fn<RunsStoreApi["decideApproval"]>(async (approvalId, decision) => answered({ id: approvalId, status: "denied", decision }));
    const store = new RunsStore({
      apiUrl: "http://api.test",
      api: { getRun: vi.fn(), stopRun: vi.fn(), decideApproval },
      createStream: () => ({ start: () => {}, stop: () => {}, reconnectNow: () => {}, running: false }),
    });
    await store.decide("run-1", "ap-plan", "deny", { cancel: true, by: ALEX });
    expect(decideApproval).toHaveBeenLastCalledWith("ap-plan", "deny", undefined, undefined, { cancel: true });
    await store.decide("run-1", "ap-plan", "deny", { message: "Keep the old menu link too", by: ALEX });
    expect(decideApproval).toHaveBeenLastCalledWith("ap-plan", "deny", "Keep the old menu link too");
    expect(store.getRun("run-1").approvals["ap-plan"]).toMatchObject({ status: "denied" });
  });
});
