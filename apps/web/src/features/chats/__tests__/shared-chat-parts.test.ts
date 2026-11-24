import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import type { Chat } from "@/lib/api/types";
import { renameChange } from "../api";
import { hiddenEndLead, hiddenPlaces, hiddenReason, hiddenStepsLead, stepRows } from "../hidden-text";
import { applyRunEvents, canStopRun, emptyRunState, runEndParts, stopBlock, type RunState, type StepView } from "../run-state";
import { parseApproval, parseRunEvent, type RunEvent } from "../run-types";
import { isSharedChat, saveChatTitle } from "../use-chat-sharing";

/*
 * The shared-chat states of W28 to W36 as plain data: hidden parts with folders and data sources
 * (contracts/chat-sharing.md), who may stop a run, when a chat reads as shared, and renaming.
 */

const priya = { userId: "u-priya", name: "Priya Shah" };
const sam = { userId: "u-sam", name: "Sam Lee" };

function events(...items: Array<[string, Record<string, unknown>]>): RunEvent[] {
  return items.map(([type, data], index) => {
    const event = parseRunEvent(type, { seq: index + 1, ...data });
    if (!event) throw new Error(`The parser dropped ${type}`);
    return event;
  });
}
const replay = (...items: Array<[string, Record<string, unknown>]>): RunState => applyRunEvents(emptyRunState("run-1"), events(...items));

const step = (stepId: string, change: Partial<StepView> = {}): StepView => ({
  stepId,
  tool: { name: "read_file", server: "otterflo" },
  title: `Read ${stepId}`,
  status: "ok",
  summary: null,
  ...change,
});

afterEach(() => vi.restoreAllMocks());

describe("hidden parts with data sources (W28)", () => {
  it("reads a step hidden by a data source apart from one hidden by a folder", () => {
    const [byFolder, bySource, unnamed] = events(
      ["step.started", { stepId: "s1", hidden: true, source: "Customer data" }],
      ["step.started", { stepId: "s2", hidden: true, dataSource: "Larkspur" }],
      ["step.started", { stepId: "s3", hidden: true }],
    );
    expect(byFolder).toMatchObject({ hidden: "Customer data", hiddenKind: "folder", title: "" });
    expect(bySource).toMatchObject({ hidden: "Larkspur", hiddenKind: "dataSource", title: "" });
    // No place on record: a folder, unnamed.
    expect(unnamed).toMatchObject({ hidden: "", hiddenKind: "folder" });
  });

  it("hides the answer, the card and the end when only a data source hides them", () => {
    const state = replay(
      ["step.started", { stepId: "s1", hidden: true, dataSource: "Larkspur" }],
      ["step.finished", { stepId: "s1", status: "ok", hidden: true, dataSource: "Larkspur" }],
      ["message.delta", { hidden: true, sources: [], dataSources: ["Larkspur"] }],
      ["message.completed", { messageId: "m-2", hidden: true, sources: [], dataSources: ["Larkspur"] }],
      [
        "approval.requested",
        { approval: { id: "a-1", runId: "run-1", requestedFor: priya, status: "pending", hidden: true, sources: [], dataSources: ["Larkspur"] } },
      ],
      ["run.finished", { status: "finished", summary: null, usage: null, changedFiles: [], conflicts: [], hidden: true, sources: [], dataSources: ["Larkspur"] }],
    );
    const text = state.blocks.filter((block) => block.kind === "text");
    expect(text).toEqual([expect.objectContaining({ text: "", hidden: [], hiddenDataSources: ["Larkspur"], completed: true, messageId: "m-2" })]);
    expect(state.approvals["a-1"]).toMatchObject({ hidden: true, sources: [], dataSources: ["Larkspur"], tool: "" });
    expect(state.endHidden).toEqual([]);
    expect(runEndParts(state)).toMatchObject({ summary: null, hidden: [], hiddenDataSources: ["Larkspur"] });
  });

  it("keeps both kinds together, a folder's and a data source's, without repeats", () => {
    const state = replay(
      ["message.delta", { hidden: true, sources: ["Finance"], dataSources: ["Larkspur"] }],
      ["message.delta", { hidden: true, sources: ["Finance"], dataSources: ["Larkspur", "Billing"] }],
      ["message.completed", { messageId: "m-1", hidden: true, sources: ["Customer data"], dataSources: ["Larkspur"] }],
    );
    expect(state.blocks).toEqual([
      expect.objectContaining({ hidden: ["Customer data", "Finance"], hiddenDataSources: ["Larkspur", "Billing"] }),
    ]);
    expect(hiddenPlaces(["Finance", "Finance"], ["Larkspur"])).toEqual([
      { name: "Finance", kind: "folder" },
      { name: "Larkspur", kind: "dataSource" },
    ]);
  });

  it("reads a hidden card's data sources from the approvals list too", () => {
    const card = parseApproval({ id: "a-2", runId: "run-1", requestedFor: priya, status: "allowed", hidden: true, sources: [], dataSources: ["Larkspur"] });
    expect(card).toMatchObject({ hidden: true, dataSources: ["Larkspur"], title: "" });
    expect(parseApproval({ id: "a-3", runId: "run-1", requestedFor: priya, status: "pending", hidden: true, sources: ["Finance"] })).not.toHaveProperty(
      "dataSources",
    );
  });

  it("says why a part is hidden, by what hid it", () => {
    expect(hiddenReason(hiddenPlaces(["Customer data"]))).toEqual({ lead: "It used", tail: "which you can't open" });
    expect(hiddenReason(hiddenPlaces([], ["Larkspur"]))).toEqual({ lead: "It read", tail: "with more access than yours" });
    expect(hiddenReason(hiddenPlaces(["Finance"], ["Larkspur"])).tail).toContain("can't see in full");
    // A part stored before sharing, with nothing on record.
    expect(hiddenReason([])).toEqual({ lead: "It used a folder you can't open", tail: "" });
    expect(hiddenStepsLead(1)).toBe("A step in");
    expect(hiddenStepsLead(2)).toBe("2 steps in");
    expect(hiddenEndLead("finished", "2 min")).toBe("Finished in 2 min");
    expect(hiddenEndLead("failed", "1 min")).toBe("Failed after 1 min");
    expect(hiddenEndLead("stopped", null)).toBe("Stopped");
  });

  it("folds hidden steps in a row that used one place, and keeps a waiting one apart", () => {
    const steps = [
      step("s1"),
      step("s2", { hidden: "Customer data", hiddenKind: "folder", title: "" }),
      step("s3", { hidden: "Customer data", hiddenKind: "folder", title: "" }),
      step("s4", { hidden: "Larkspur", hiddenKind: "dataSource", title: "" }),
      step("s5", { hidden: "Customer data", hiddenKind: "folder", title: "", status: "running" }),
      step("s6", { hidden: "Customer data", hiddenKind: "folder", title: "", status: "running" }),
    ];
    const rows = stepRows(steps, (item) => item.stepId === "s6");
    expect(rows.map((row) => (row.type === "step" ? row.step.stepId : `${row.place.kind}:${row.place.name}:${row.steps.length}${row.waiting ? ":waiting" : ""}`))).toEqual([
      "s1",
      "folder:Customer data:2",
      "dataSource:Larkspur:1",
      "folder:Customer data:1",
      "folder:Customer data:1:waiting",
    ]);
  });
});

describe("who may stop someone else's run (W31)", () => {
  const run = { run: { startedBy: priya } } as Pick<RunState, "run"> as RunState;

  it("lets the person it acts for, the creator, owners and admins stop it; not other members", () => {
    expect(canStopRun(run, { viewerId: sam.userId, chatAccess: "reply", role: "member" })).toBe(false);
    expect(canStopRun(run, { viewerId: sam.userId, chatAccess: "view", role: "member" })).toBe(false);
    expect(canStopRun(run, { viewerId: priya.userId, chatAccess: "reply", role: "member" })).toBe(true);
    expect(canStopRun(run, { viewerId: sam.userId, chatAccess: "owner", role: "member" })).toBe(true);
    expect(canStopRun(run, { viewerId: sam.userId, chatAccess: "reply", role: "admin" })).toBe(true);
  });

  it("names who can stop it in the popover: one row when the run's person made the chat", () => {
    expect(stopBlock(priya, priya)).toEqual({ owner: "Priya", people: [{ name: "Priya", does: "runs it, made this chat" }] });
    expect(stopBlock(sam, priya)).toEqual({
      owner: "Sam",
      people: [
        { name: "Sam", does: "runs it" },
        { name: "Priya", does: "made this chat" },
      ],
    });
    // Before the run or the members load: no names, still a sentence.
    expect(stopBlock(null, null)).toEqual({ owner: "this", people: [] });
  });
});

describe("a chat as shared", () => {
  const chat = (change: Partial<Chat>): Chat => ({
    id: "chat-1",
    workspaceId: "ws",
    title: "Accounts likely to churn",
    createdBy: priya.userId,
    createdAt: "2026-11-20T16:04:00.000Z",
    updatedAt: "2026-11-23T09:00:00.000Z",
    ...change,
  });

  it("reads as shared for a member, and for its creator once it has members", () => {
    expect(isSharedChat(chat({ access: "view" }))).toBe(true);
    expect(isSharedChat(chat({ access: "reply" }))).toBe(true);
    expect(isSharedChat(chat({ access: "owner", memberCount: 0 }))).toBe(false);
    expect(isSharedChat(chat({ access: "owner", memberCount: 2 }))).toBe(true);
    // The members list knew before the chat did.
    expect(isSharedChat(chat({ access: "owner", memberCount: 0 }), 1)).toBe(true);
    expect(isSharedChat(undefined)).toBe(false);
  });
});

describe("renaming a chat (W33, W36)", () => {
  it("sends a new title, null to clear it, and nothing when it didn't change", () => {
    expect(renameChange("Accounts likely to churn", "Churn risks, December")).toEqual({ title: "Churn risks, December" });
    expect(renameChange("Accounts likely to churn", "  Accounts   likely to churn ")).toBeNull();
    expect(renameChange("Accounts likely to churn", "   ")).toEqual({ title: null });
    expect(renameChange(null, "")).toBeNull();
    expect(renameChange(null, "x".repeat(250))).toEqual({ title: "x".repeat(200) });
  });

  function seeded() {
    const client = new QueryClient();
    const chat: Chat = {
      id: "chat-1",
      workspaceId: "ws",
      title: "Accounts likely to churn",
      createdBy: priya.userId,
      access: "owner",
      createdAt: "2026-11-20T16:04:00.000Z",
      updatedAt: "2026-11-23T09:00:00.000Z",
    };
    client.setQueryData(queryKeys.chat("chat-1"), chat);
    client.setQueryData(queryKeys.chats("ws"), [chat]);
    return client;
  }

  it("puts the saved title on the chat and its row", async () => {
    const client = seeded();
    const request = vi.spyOn(api, "request").mockResolvedValue({ id: "chat-1", title: "Churn risks, December" } as never);
    await expect(saveChatTitle(client, "ws", "chat-1", "Churn risks, December")).resolves.toEqual({ ok: true });
    expect(request).toHaveBeenCalledWith("PATCH", "/v1/chats/chat-1", { title: "Churn risks, December" });
    expect(client.getQueryData<Chat>(queryKeys.chat("chat-1"))?.title).toBe("Churn risks, December");
    expect(client.getQueryData<Chat[]>(queryKeys.chats("ws"))?.[0]?.title).toBe("Churn risks, December");
  });

  it("keeps the old name when the rename fails, and hands back the error for Retry", async () => {
    const client = seeded();
    const failure = new Error("Only the chat's creator can rename it.");
    vi.spyOn(api, "request").mockRejectedValue(failure);
    await expect(saveChatTitle(client, "ws", "chat-1", "Churn risks, December")).resolves.toEqual({ ok: false, error: failure });
    expect(client.getQueryData<Chat>(queryKeys.chat("chat-1"))?.title).toBe("Accounts likely to churn");
    expect(client.getQueryData<Chat[]>(queryKeys.chats("ws"))?.[0]?.title).toBe("Accounts likely to churn");
  });
});
