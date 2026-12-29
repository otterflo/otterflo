import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@otterflo/ui/components/sonner";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree } from "@/test/fixtures";
import { budgetNotes } from "@/features/spend/budget-notes";
import { draftsOf } from "../drafts";
import { emptyRunState } from "../run-state";
import type { Run } from "../run-types";
import { messageQueue } from "../send";
import type { ChatComposer } from "../use-chat-composer";
import { runsStore } from "../use-runs";
import { AWAY, boxGoing, boxIn, freshDevice, HOME, later, MARKETING, memory, pickRow, refuse, remember, server, SONNET, words, workspace } from "./box-fixtures";
import { ALEX, chat, loaded, message, SAM, scene, working, type Scene } from "./open-chat-fixtures";

/*
 * The message box without a browser (./use-chat-composer.ts): what a message goes out with, to a
 * chat, to a run at work or as a new chat's first one, and what comes of it. One render, then the
 * calls the box or a screen with a field of its own would make. What goes out for every pick is in
 * ./box-requests.test.ts.
 */

const tree = loadTree(emptyTree, fullTree());
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => tree,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
}));

beforeEach(freshDevice);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a new chat's first message", () => {
  it("makes the chat, titled from it, and goes there with what was picked", async () => {
    const at = workspace();
    remember(at, { models: { otterflo: "openai/gpt-6.2-sol" } });
    const asked = server(at);
    const { box, heard } = boxIn(at, null);
    await box.send(words("Draft the launch email", { attachments: ["file-1"] }));
    expect(asked).toEqual([
      ["POST /v1/workspaces/:id/chats", { title: "Draft the launch email" }],
      [
        "POST /v1/chats/chat-new/messages",
        { content: "Draft the launch email", attachments: [{ nodeId: "file-1" }], agent: { id: "otterflo", model: { provider: "openai", id: "gpt-6.2-sol" } } },
      ],
    ]);
    // The screen opens the chat before it hears that the message went.
    expect(heard).toEqual(["made chat-new", "sent"]);
    // The next new chat goes to the same agent.
    expect(memory.get(`otterflo.chats.agent.${at.workspaceId}`)).toBe(JSON.stringify("otterflo"));
  });

  it("goes to the agent used last, which a chat that has one doesn't", async () => {
    const at = workspace();
    remember(at, { agent: "codex" });
    expect(boxIn(at, null).box.agent).toEqual({ id: "codex", name: "Codex" });
    loaded(at, chat(at, { agentId: "otterflo" }), []);
    expect(boxIn(at, "chat-1").box.agent).toEqual({ id: "otterflo", name: "Otterflo" });
  });

  it("goes nowhere while no agent can answer, and says so", async () => {
    const at = workspace({ agents: [] });
    const asked = server(at);
    const said = vi.spyOn(toast, "error").mockReturnValue(1);
    const { box, heard } = boxIn(at, null);
    expect(box.agent).toBeNull();
    await expect(box.send(words("Draft the launch email"))).rejects.toThrow("No agent");
    expect(said).toHaveBeenCalledWith("No agent can answer here yet", { description: "An owner or admin can set one up in Settings." });
    expect(asked).toEqual([]);
    expect(heard).toEqual([]);
  });

  it("goes to the chat already made for it when it was refused and is sent again", async () => {
    const at = workspace();
    let refused = false;
    const asked = server(at, {
      "POST /v1/chats/chat-new/messages": () => {
        if (refused) return message({ id: "m1", chatId: "chat-new" });
        refused = true;
        return refuse(400, "invalid", "The model isn't available.")();
      },
    });
    const { box, heard } = boxIn(at, null);
    await expect(box.send(words("Draft the launch email"))).rejects.toThrow("The model isn't available.");
    expect(heard).toEqual([]);
    await box.send(words("Draft the launch email, shorter"));
    expect(asked.map(([route]) => route)).toEqual([
      "POST /v1/workspaces/:id/chats",
      "POST /v1/chats/chat-new/messages",
      "PATCH /v1/chats/chat-new",
      "POST /v1/chats/chat-new/messages",
    ]);
    expect(asked[2]![1]).toEqual({ title: "Draft the launch email, shorter" });
    expect(heard).toEqual(["made chat-new", "sent"]);
  });

  it("goes to the chat its pasted files made, which it names", async () => {
    const at = workspace();
    const asked = server(at);
    const { box, heard } = boxIn(at, null);
    // Two files at once: one chat holds both.
    expect(await Promise.all([box.composer.chatFor(), box.composer.chatFor()])).toEqual(["chat-new", "chat-new"]);
    await box.send(words("What is wrong in this picture?", { attachments: ["pasted-1"] }));
    expect(asked).toEqual([
      ["POST /v1/workspaces/:id/chats", {}],
      ["PATCH /v1/chats/chat-new", { title: "What is wrong in this picture?" }],
      [
        "POST /v1/chats/chat-new/messages",
        { content: "What is wrong in this picture?", attachments: [{ nodeId: "pasted-1" }], agent: { id: "otterflo", model: SONNET } },
      ],
    ]);
    expect(heard).toEqual(["made chat-new", "sent"]);
  });

  it("makes another chat for its files when the first try failed", async () => {
    const at = workspace();
    let tries = 0;
    server(at, {
      "POST /v1/workspaces/:id/chats": () => (++tries === 1 ? refuse(500, "server_error", "Try again.")() : chat(at, { id: "chat-new" })),
    });
    const { box } = boxIn(at, null);
    await expect(box.composer.chatFor()).rejects.toThrow("Try again.");
    expect(await box.composer.chatFor()).toBe("chat-new");
  });
});

describe("a message in a chat", () => {
  it("goes with the chat's own mode and Private files, and the screen hears before the answer", async () => {
    const at = workspace();
    remember(at, { ask: ["chat-1"], myFiles: ["chat-1"] });
    loaded(at, chat(at, { agentId: "otterflo" }), []);
    const heard: string[] = [];
    const asked = server(at, {
      "POST /v1/chats/chat-1/messages": () => {
        heard.push("answered");
        return message({ id: "m1" });
      },
    });
    const { box } = boxIn(at, "chat-1", { onSending: (to) => heard.push(`sending in ${to}`), onSent: () => heard.push("sent") });
    await box.send(words("Check the plan again"));
    expect(asked).toEqual([
      ["POST /v1/chats/chat-1/messages", { content: "Check the plan again", attachments: [], agent: { id: "otterflo", model: SONNET, myFiles: true, permissionMode: "ask" } }],
    ]);
    expect(heard).toEqual(["sending in chat-1", "answered", "sent"]);
  });

  it("goes into the person's run at work: after its current step, or after its work", async () => {
    const at = workspace();
    loaded(at, chat(at), [message({ id: "m1", runId: "run-1" })]);
    working(at, "run-1");
    const asked = server(at, { "POST /v1/runs/run-1/messages": (body) => message({ id: `m-${JSON.stringify(body).length}`, runId: "run-1" }) });
    const { box, heard } = boxIn(at, "chat-1");
    expect(box.composer).toMatchObject({ running: true, heldForNext: false });
    await box.send(words("Use the Q4 numbers", { delivery: "steer" }));
    await box.send(words("Then write it up", { delivery: "follow_up" }));
    expect(asked).toEqual([
      ["POST /v1/runs/run-1/messages", { content: "Use the Q4 numbers", attachments: [], agent: { id: "otterflo", model: SONNET }, delivery: "steer" }],
      ["POST /v1/runs/run-1/messages", { content: "Then write it up", attachments: [], agent: { id: "otterflo", model: SONNET }, delivery: "follow_up" }],
    ]);
    expect(heard).toEqual(["sending in chat-1", "sent", "sending in chat-1", "sent"]);
  });

  it("says when it would only start the next run: the one at work is someone else's", () => {
    const at = workspace();
    loaded(at, chat(at, { access: "reply", createdBy: SAM.userId, memberCount: 1 }), [message({ id: "m1", runId: "run-1" })]);
    working(at, "run-1", SAM);
    expect(boxIn(at, "chat-1").box.composer).toMatchObject({ running: true, heldForNext: true, stopDisabledReason: expect.stringContaining("Only Sam"), shared: true });
  });

  it("waits here for a run that went first, and counts as sent", async () => {
    const at = workspace();
    loaded(at, chat(at), []);
    server(at, { "POST /v1/chats/chat-1/messages": refuse(409, "conflict", "An agent is at work here.") });
    const { box, heard } = boxIn(at, "chat-1");
    await box.send(words("And the Q4 numbers"));
    expect(messageQueue(at.workspaceId).get("chat-1")?.input).toEqual({ content: "And the Q4 numbers", attachments: [], agent: { id: "otterflo", model: SONNET } });
    expect(heard).toEqual(["sending in chat-1", "sent"]);
  });

  it("comes back when the API refuses it, and isn't sent", async () => {
    const at = workspace();
    loaded(at, chat(at), []);
    server(at, { "POST /v1/chats/chat-1/messages": refuse(400, "invalid", "The model isn't available.") });
    const { box, heard } = boxIn(at, "chat-1");
    await expect(box.send(words("Check the plan again"))).rejects.toThrow("The model isn't available.");
    expect(heard).toEqual(["sending in chat-1"]);
  });

  it("gives the keyboard back to the box when the note about it is put away", () => {
    const at = workspace();
    draftsOf(at.workspaceId).write("home", "Plan the spring sale");
    boxIn(at, null, HOME).box.dismissRefusal();
    expect(draftsOf(at.workspaceId).get("home")).toMatchObject({ text: "Plan the spring sale", cue: true });
  });

  it("leaves a note in its chat when a budget refused it, with the message to ask about", async () => {
    const at = workspace();
    loaded(at, chat(at), []);
    server(at, {
      "POST /v1/chats/chat-1/messages": refuse(403, "budget_spent", "Marketing's budget is spent.", {
        budget: { id: "b1", scope: "team", name: "Marketing" },
        requestable: true,
        month: "2026-11",
        limitCents: 5000,
        spentCents: 5000,
        heldCents: 0,
      }),
    });
    const { box } = boxIn(at, "chat-1");
    await expect(box.send(words("Check the plan again"))).rejects.toThrow("Marketing's budget is spent.");
    const note = budgetNotes(at.workspaceId).get("chat-1");
    expect(note?.refusal.budget.id).toBe("b1");
    expect(note?.input).toEqual({ chat: { chatId: "chat-1", content: "Check the plan again", attachments: [], agent: { id: "otterflo", model: SONNET } } });
    expect(box.budgetNote).toMatchObject({ workspaceId: at.workspaceId, chatId: "chat-1", waiting: false });
  });

  it("can't be written in a chat shared to view", async () => {
    const at = workspace();
    loaded(at, chat(at, { access: "view", createdBy: SAM.userId, memberCount: 1 }), []);
    const asked = server(at);
    const { box, heard } = boxIn(at, "chat-1");
    await expect(box.send(words("Check the plan again"))).rejects.toThrow("You can read this chat, not reply");
    expect(asked).toEqual([]);
    expect(heard).toEqual([]);
  });
});

describe("starting a run again", () => {
  /** A run that ended, as the runs store has it once its page of the chat loaded. */
  const ended = (at: Scene, change: Partial<Run>) => {
    const run = { id: "run-1", agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" }, startedBy: ALEX, model: SONNET, status: "failed", sandbox: null, ...change } as Run;
    vi.spyOn(runsStore(at.workspaceId, at.client), "getRun").mockReturnValue({ ...emptyRunState("run-1"), run, status: "failed", ended: true });
  };

  it("sends the message that started it once more, the way it went", async () => {
    const at = workspace();
    loaded(at, chat(at), [message({ id: "m1", runId: "run-1", content: "Draft the launch email", attachments: [{ nodeId: "file-1" }] })]);
    ended(at, { auto: true, effort: "high", planFirst: true, permissionMode: "ask" });
    const asked = server(at);
    boxIn(at, "chat-1").box.startAgain("run-1");
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect(asked).toEqual([
      [
        "POST /v1/chats/chat-1/messages",
        {
          content: "Draft the launch email",
          attachments: [{ nodeId: "file-1" }],
          agent: { id: "otterflo", model: { provider: "auto", id: "auto" }, effort: "high", planFirst: true, permissionMode: "ask" },
        },
      ],
    ]);
  });

  it("is about the same thing, down to the line that was pointed at, whose file isn't attached a second time", async () => {
    const at = workspace({ messageFields: ["about", "answer"] });
    const parts = [{ kind: "line", label: "The last line", place: "line 14" }];
    const about = { kind: "node" as const, id: "brief", name: "brief.md", nodeId: "brief", parts };
    loaded(at, chat(at), [
      message({ id: "m1", runId: "run-1", content: "Make it shorter", attachments: [{ nodeId: "file-1" }, { nodeId: "brief" }], about }),
      message({ id: "m2", runId: "run-2", content: "Shorter", about: { hidden: true } }),
    ]);
    ended(at, {});
    const asked = server(at);
    boxIn(at, "chat-1").box.startAgain("run-1");
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]![1]).toMatchObject({ content: "Make it shorter", attachments: [{ nodeId: "file-1" }], about: { kind: "node", id: "brief", parts } });
    boxIn(at, "chat-1").box.startAgain("run-2");
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[1]![1]).not.toHaveProperty("about");
  });

  it("goes back to the person's own machine without a model: their plan picks it", async () => {
    const at = workspace();
    loaded(at, chat(at), [message({ id: "m1", runId: "run-1" })]);
    const where = "mac:00000000-0000-4000-8000-000000000301";
    ended(at, { agent: { id: "codex", name: "Codex", harness: "codex" }, planFirst: true, location: { where, name: "Alex's Mac" } as unknown as Run["location"] });
    const asked = server(at);
    boxIn(at, "chat-1").box.startAgain("run-1");
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]![1]).toEqual({ content: "Draft the launch email", attachments: [], agent: { id: "codex", where } });
  });

  it("goes by its own agent's name from the first moment, whichever agent the box shows", async () => {
    const at = workspace();
    loaded(at, chat(at, { agentId: "otterflo" }), [message({ id: "m1", runId: "run-1" })]);
    ended(at, { agent: { id: "codex", name: "Codex", harness: "codex" } });
    const store = runsStore(at.workspaceId, at.client);
    const seeded = vi.spyOn(store, "seed").mockReturnValue(undefined);
    vi.spyOn(store, "follow").mockReturnValue(undefined);
    server(at, { "POST /v1/chats/chat-1/messages": () => message({ id: "m2", runId: "run-2" }) });
    const { box } = boxIn(at, "chat-1");
    expect(box.composer.picker.label.text).toContain("Sonnet");
    box.startAgain("run-1");
    await vi.waitFor(() => expect(seeded).toHaveBeenCalledOnce());
    expect(seeded).toHaveBeenCalledWith("run-2", expect.objectContaining({ agent: { id: "codex", name: "Codex", harness: "codex" } }));
  });

  it("elsewhere, puts its message back before what is typed, and leaves the focus to the menu that opens", () => {
    const at = workspace();
    loaded(at, chat(at), [message({ id: "m1", runId: "run-1", content: "Draft the launch email", attachments: [{ nodeId: "file-1" }] })]);
    const drafts = draftsOf(at.workspaceId);
    drafts.write("chat-1", "Shorter, please");
    const { boxes } = boxGoing(at, [{ chatId: "chat-1", then: (box) => box.startElsewhere("run-1") }, { chatId: "chat-1" }]);
    expect(boxes[1]!.composer.whereMenuOpen).toBe(true);
    expect(drafts.get("chat-1")).toMatchObject({ text: "Draft the launch email\n\nShorter, please", files: [{ id: "file-1" }], cue: false });
  });

  it("says so when the message that started it isn't loaded", () => {
    const at = workspace();
    loaded(at, chat(at), []);
    const asked = server(at);
    const said = vi.spyOn(toast, "error").mockReturnValue(1);
    boxIn(at, "chat-1").box.startAgain("run-9");
    expect(said).toHaveBeenCalledWith("Couldn't start it again", expect.anything());
    expect(asked).toEqual([]);
  });
});

describe("a box away from the chat panel", () => {
  /** What the box shows, without the functions it calls. */
  const shown = (box: ChatComposer) => JSON.parse(JSON.stringify(box)) as unknown;

  it("needs no open chat: it answers as the panel's does for one with no id", () => {
    const at = workspace();
    const alone = boxIn(at, null, AWAY).box;
    // Its words are its own: another box for a new chat has others.
    const panel = boxIn(at, null).box;
    expect(shown(alone)).toEqual(shown({ ...panel, composer: { ...panel.composer, draftKey: "elsewhere", inPanel: false } }));
    expect(panel.composer).toMatchObject({ draftKey: "new", inPanel: true });
    expect(alone.composer).toMatchObject({
      draftKey: "elsewhere",
      running: false,
      stopping: false,
      heldForNext: false,
      shared: false,
      access: { state: "private", pending: true },
      mode: { value: "auto", modes: ["auto", "ask", "plan_first"] },
      myFiles: { on: false },
      picker: { picked: "otterflo|anthropic/claude-sonnet-5-5" },
    });
    expect(alone).toMatchObject({ refusal: null, asks: [], budgetNote: { chatId: null, waiting: false } });
  });

  it("shows the picks made in the panel's, and the panel's shows its own", () => {
    const at = workspace();
    pickRow(boxIn(at, null).box, "otterflo|openai/gpt-6.2-sol");
    const alone = boxIn(at, null, AWAY).box;
    expect(alone.composer.picker.picked).toBe("otterflo|openai/gpt-6.2-sol");
    pickRow(alone, "codex");
    expect(boxIn(at, null).box.agent?.id).toBe("codex");
    // The other agent keeps its model.
    expect(memory.get(`otterflo.chats.models.${at.workspaceId}`)).toBe(JSON.stringify({ otterflo: "openai/gpt-6.2-sol" }));
  });

  it("stays where it is and starts over: its next message makes another chat", async () => {
    const at = workspace();
    let made = 0;
    const asked = server(at, { "POST /v1/workspaces/:id/chats": () => chat(at, { id: `chat-${++made}` }) });
    const { box, heard } = boxIn(at, null, AWAY);
    await box.send(words("Draft the launch email"));
    await box.send(words("Plan the spring sale"));
    expect(asked.map(([route]) => route)).toEqual([
      "POST /v1/workspaces/:id/chats",
      "POST /v1/chats/chat-1/messages",
      "POST /v1/workspaces/:id/chats",
      "POST /v1/chats/chat-2/messages",
    ]);
    expect(heard).toEqual(["made chat-1", "sent", "made chat-2", "sent"]);
  });

  it("unlike the panel's, which goes on in the chat it made", async () => {
    const at = workspace();
    let made = 0;
    const asked = server(at, { "POST /v1/workspaces/:id/chats": () => chat(at, { id: `chat-${++made}` }) });
    const { box } = boxIn(at, null);
    await box.send(words("Draft the launch email"));
    await box.send(words("Shorter, please"));
    expect(asked.map(([route]) => route)).toEqual([
      "POST /v1/workspaces/:id/chats",
      "POST /v1/chats/chat-1/messages",
      "PATCH /v1/chats/chat-1",
      "POST /v1/chats/chat-1/messages",
    ]);
  });

  it("is ready once the agents and runners have loaded", () => {
    expect(boxIn(scene(), null, AWAY).box).toMatchObject({ ready: false, agent: null });
    expect(boxIn(workspace(), null, AWAY).box).toMatchObject({ ready: true, agent: { id: "otterflo" } });
  });

  it("shows a chat's sharing only where the screen can open it", () => {
    const at = workspace();
    loaded(at, chat(at), []);
    at.client.setQueryData(["chats", "chat-1", "members"], { creator: { ...ALEX, image: null }, members: [{ ...SAM, image: null, access: "reply", addedBy: null, addedAt: "2026-11-22T09:00:00.000Z" }] });
    expect(boxIn(at, "chat-1").box.composer.access).toBeNull();
    expect(boxIn(at, "chat-1", { onShare: () => undefined }).box.composer.access).toMatchObject({ state: "people", people: ["Sam Taylor"], canManage: true, pending: false });
  });
});

describe("a box that stays on screen while the person goes to another workspace", () => {
  /** Alex's two workspaces in one tab, with everything the box picks from loaded for both. */
  function two() {
    const at = workspace();
    const other = workspace();
    for (const query of other.client.getQueryCache().getAll()) at.client.setQueryData(query.queryKey, query.state.data);
    return { at, other };
  }

  it("leaves there what was picked and written for a new chat", async () => {
    const { at, other } = two();
    const asked = server(at, { [`POST /v1/workspaces/${other.workspaceId}/chats`]: () => chat(other, { id: "chat-other" }) });
    const picks = (box: ChatComposer) => {
      const { picker, myFiles, focus } = box.composer;
      pickRow(box, "codex");
      picker.effort!.onChange("max");
      myFiles!.onChange(true);
      focus!.onChange(MARKETING);
    };
    const { boxes } = boxGoing(at, [{ then: picks }, {}, { workspaceId: other.workspaceId }], AWAY);
    const [, picked, there] = boxes;
    const shown = ({ agent, composer }: ChatComposer) => ({ agent: agent?.id, effort: composer.picker.effort?.value, myFiles: composer.myFiles?.on, focus: composer.focus?.value });
    expect(shown(picked!)).toEqual({ agent: "codex", effort: "max", myFiles: true, focus: MARKETING });
    expect(shown(there!)).toEqual({ agent: "otterflo", effort: "medium", myFiles: false, focus: null });
    await there!.send(words("Draft the launch email"));
    expect(asked).toEqual([
      [`POST /v1/workspaces/${other.workspaceId}/chats`, { title: "Draft the launch email" }],
      ["POST /v1/chats/chat-other/messages", { content: "Draft the launch email", attachments: [], agent: { id: "otterflo", model: SONNET } }],
    ]);
  });

  it("makes a chat there, when the first workspace answers late with the one it made", async () => {
    const { at, other } = two();
    const made = later<unknown>();
    const asked = server(at, {
      "POST /v1/workspaces/:id/chats": made.answer,
      "POST /v1/chats/chat-new/messages": refuse(400, "invalid", "The model isn't available."),
      [`POST /v1/workspaces/${other.workspaceId}/chats`]: () => chat(other, { id: "chat-other" }),
    });
    let first: Promise<unknown> | undefined;
    const { boxes } = boxGoing(at, [{ then: (box) => (first = box.send(words("Draft the launch email"))) }, { workspaceId: other.workspaceId }], AWAY);
    const [, there] = boxes;
    made.give(chat(at, { id: "chat-new" }));
    await expect(first).rejects.toThrow("The model isn't available.");
    await there!.send(words("Plan the spring sale"));
    expect(asked.map(([route]) => route)).toEqual([
      "POST /v1/workspaces/:id/chats",
      "POST /v1/chats/chat-new/messages",
      `POST /v1/workspaces/${other.workspaceId}/chats`,
      "POST /v1/chats/chat-other/messages",
    ]);
  });

  it("sends a message that waited from the workspace it was written in, and nothing that is being written in the other one", async () => {
    const { at, other } = two();
    const asked = server(at);
    const [here, there] = [draftsOf(at.workspaceId), draftsOf(other.workspaceId)];
    here.addUploads("home", [{ key: "up-1", name: "screen.png", size: 1200, type: "image/png", preview: null, status: "uploading", progress: 0.4, nodeId: null, error: null }]);
    const write = (box: ChatComposer) => {
      here.write("home", "What is wrong here?");
      box.composer.onSend();
    };
    boxGoing(at, [{ then: write }, { workspaceId: other.workspaceId, then: () => there.write("home", "Half a sentence") }, { workspaceId: other.workspaceId }], HOME);
    here.uploadChanged({ type: "done", key: "up-1", nodeId: "node-1", name: "screen.png" });
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    expect(asked).toEqual([
      ["POST /v1/workspaces/:id/chats", { title: "What is wrong here?" }],
      ["POST /v1/chats/chat-new/messages", { content: "What is wrong here?", attachments: [{ nodeId: "node-1" }], agent: { id: "otterflo", model: SONNET } }],
    ]);
    expect(there.get("home")).toMatchObject({ text: "Half a sentence", sending: null });
  });
});
