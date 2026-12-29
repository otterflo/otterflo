import { describe, expect, it } from "vitest";
import { approvalOutcome } from "../approval-text";
import type { RunStreamOptions } from "../run-stream";
import { parseApproval, parseRunEvent, type Approval, type Run } from "../run-types";
import { RunsStore } from "../runs-store";
import { approvalStepParts } from "../work-lines";

/*
 * Cards that end without an answer in their own run: a newer card takes their place, or their run
 * is over by then and takes no more events (contracts/plugins.md, "Changing a card that waits" and
 * "Waiting actions").
 */

const alex = { userId: "u_alex", name: "Alex Morgan" };

const card = (id: string, runId: string, plugin: Record<string, unknown> = {}) => ({
  id,
  runId,
  title: "Send this email to riley@globex.example",
  details: "",
  tool: "run_plugin_api",
  input: {},
  requestedFor: alex,
  status: "pending",
  decision: null,
  message: null,
  createdAt: "2026-12-27T10:00:00.000Z",
  decidedAt: null,
  expiresAt: "2026-12-28T10:00:00.000Z",
  plugin: {
    account: { id: "ac-1", name: "alex@acme.example" },
    items: 1,
    preview: { kind: "email", to: ["riley@globex.example"], subject: "Hello", body: "Hello" },
    waiting: true,
    ...plugin,
  },
});

/** A store that follows two runs, and what their streams say. */
function following() {
  const streams = new Map<string, RunStreamOptions>();
  const never = <T>() => new Promise<T>(() => undefined);
  const store = new RunsStore({
    apiUrl: "",
    api: { getRun: () => never<Run>(), stopRun: async () => undefined, decideApproval: () => never<Approval>() },
    createStream: (options) => {
      streams.set(options.runId, options);
      return { start() {}, stop() {}, reconnectNow() {}, running: true };
    },
  });
  store.watch("run-1");
  store.watch("run-2");
  const say = (runId: string, type: string, data: Record<string, unknown>) => streams.get(runId)!.onEvent(parseRunEvent(type, data)!);
  return { store, say, cardOf: (runId: string, id: string) => store.getRun(runId).approvals[id]! };
}

describe("cards that ended", () => {
  it("says that a newer one took its place, never that it was allowed", () => {
    const { say, cardOf } = following();
    say("run-1", "approval.requested", { seq: 1, approval: card("ap-1", "run-1") });
    say("run-1", "approval.resolved", { seq: 2, approvalId: "ap-1", status: "canceled", decision: null, by: null, message: null, replacedBy: "ap-2" });
    const old = cardOf("run-1", "ap-1");
    expect(old).toMatchObject({ status: "canceled", plugin: { replacedBy: "ap-2" } });
    expect(approvalOutcome(old, null, alex.userId)).toBe("A newer one took its place");
    expect(approvalStepParts(old, null, alex.userId)[0]).toBe("A newer one took its place: ");
  });

  it("settles a card of a run that is over by the newer card in a later run", () => {
    const { say, cardOf } = following();
    say("run-1", "approval.requested", { seq: 1, approval: card("ap-1", "run-1") });
    say("run-1", "run.finished", { seq: 2, status: "finished" });
    expect(cardOf("run-1", "ap-1").status).toBe("pending");
    say("run-2", "approval.requested", { seq: 1, approval: card("ap-2", "run-2", { replaces: "ap-1" }) });
    expect(cardOf("run-1", "ap-1")).toMatchObject({ status: "canceled", plugin: { replacedBy: "ap-2" } });
    expect(cardOf("run-2", "ap-2").status).toBe("pending");
  });

  it("settles a card by an answer given on another page, and leaves runs it doesn't know alone", () => {
    const { store, say, cardOf } = following();
    say("run-1", "approval.requested", { seq: 1, approval: card("ap-1", "run-1") });
    say("run-1", "run.finished", { seq: 2, status: "finished" });
    const answer = (runId: string) => parseApproval({ ...card("ap-1", runId), status: "allowed", decision: "allow_once" })!;
    store.answered(answer("run-9"), alex);
    expect(cardOf("run-1", "ap-1").status).toBe("pending");
    store.answered(answer("run-1"), alex);
    expect(cardOf("run-1", "ap-1").status).toBe("allowed");
    expect(store.getRun("run-1").decidedBy["ap-1"]).toEqual(alex);
  });
});
