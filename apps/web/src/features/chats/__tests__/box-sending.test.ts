import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@otterflo/ui/components/sonner";
import type { Message } from "@/lib/api/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree } from "@/test/fixtures";
import type { AboutHere } from "../box-about";
import { draftsOf } from "../drafts";
import { messageQueue } from "../send";
import type { ChatUpload } from "../uploads";
import type { ChatComposer } from "../use-chat-composer";
import { boxGoing, boxIn, freshDevice, HOME, later, MARKETING, pickRow, refuse, server, SONNET, workspace } from "./box-fixtures";
import { chat, loaded, message, working, type Scene } from "./open-chat-fixtures";

/*
 * What becomes of a message once Send is pressed (../drafts.ts with ../use-chat-composer.ts): it goes
 * once, however often Enter is pressed; it waits for its files, the message before it and the
 * connection, and then goes by itself; and when it can't go, its words are back where they were
 * written, whatever the person did meanwhile.
 */

const network = vi.hoisted(() => ({ online: true, heard: new Set<() => void>() }));
vi.mock("@/lib/online", () => ({
  isOnline: () => network.online,
  useOnline: () => network.online,
  onConnectionChange: (changed: () => void) => {
    network.heard.add(changed);
    return () => network.heard.delete(changed);
  },
}));
const connection = (online: boolean) => {
  network.online = online;
  for (const changed of network.heard) changed();
};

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
  network.online = true;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const OTTERFLO = { id: "otterflo", model: SONNET };
const IN_CHAT = "POST /v1/chats/chat-1/messages";
const FIRST = "POST /v1/chats/chat-new/messages";
const MAKE = "POST /v1/workspaces/:id/chats";

/** Alex's workspace with a chat in it, and the drafts. */
function room() {
  const at = workspace();
  loaded(at, chat(at, { agentId: "otterflo" }), []);
  return { at, drafts: draftsOf(at.workspaceId) };
}

/** Writes in the box and presses Send. */
function type(at: Scene, box: ChatComposer, text: string): void {
  draftsOf(at.workspaceId).write(box.composer.draftKey, text);
  box.composer.onSend();
}
const routes = (asked: unknown[][]) => asked.map(([route]) => route);
const contents = (asked: unknown[][]) => asked.filter(([route]) => String(route).endsWith("/messages")).map(([, body]) => (body as { content: string }).content);
/** Until what was asked for is under way. */
const settled = () => new Promise<void>((go) => setTimeout(go, 0));

const upload = (change: Partial<ChatUpload> = {}): ChatUpload => ({ key: "up-1", name: "screen.png", size: 1200, type: "image/png", preview: null, status: "uploading", progress: 0.4, nodeId: null, error: null, ...change });

describe("a message in a chat", () => {
  it("goes once for two quick Enters, and the field is free for the next one at once", async () => {
    const { at, drafts } = room();
    const answer = later<Message>();
    const asked = server(at, { [IN_CHAT]: answer.answer });
    const { box } = boxIn(at, "chat-1");
    type(at, box, "Make the title shorter");
    box.composer.onSend();
    expect(drafts.get("chat-1")).toMatchObject({ text: "", sending: { text: "Make the title shorter" } });
    await settled();
    expect(asked).toHaveLength(1);
    answer.give(message({ id: "m1" }));
    await vi.waitFor(() => expect(drafts.get("chat-1").sending).toBeNull());
    expect(asked).toHaveLength(1);
    expect(drafts.get("chat-1").text).toBe("");
  });

  it("waits for the one before it, then goes; typing on meanwhile takes that back", async () => {
    const { at, drafts } = room();
    const answers = [later<Message>(), later<Message>()];
    let turn = 0;
    const asked = server(at, { [IN_CHAT]: () => answers[turn++]!.answer() });
    const { box } = boxIn(at, "chat-1");
    type(at, box, "Make the title shorter");
    type(at, box, "And the Q4 numbers");
    expect(drafts.get("chat-1")).toMatchObject({ text: "And the Q4 numbers", asked: {} });
    answers[0]!.give(message({ id: "m1" }));
    await vi.waitFor(() => expect(contents(asked)).toEqual(["Make the title shorter", "And the Q4 numbers"]));

    type(at, box, "Then send it");
    drafts.write("chat-1", "Then send it to Sam");
    expect(drafts.get("chat-1").asked).toBeNull();
    answers[1]!.give(message({ id: "m2" }));
    await settled();
    // The person says when that one goes.
    expect(contents(asked)).toHaveLength(2);
    expect(drafts.get("chat-1").text).toBe("Then send it to Sam");
  });

  it("is back in the field with its files when it can't go, before what was typed since", async () => {
    const { at, drafts } = room();
    const answer = later<Message>();
    server(at, { [IN_CHAT]: answer.answer });
    const { box } = boxIn(at, "chat-1");
    drafts.addFiles("chat-1", [{ id: "plan", name: "plan.md" }]);
    drafts.addUploads("chat-1", [upload({ status: "done", nodeId: "node-1", progress: 1 })]);
    type(at, box, "Make the title shorter");
    drafts.write("chat-1", "And the Q4 numbers");
    answer.fail(new Error("The server didn't answer"));
    await vi.waitFor(() => expect(drafts.get("chat-1").sending).toBeNull());
    expect(drafts.get("chat-1")).toMatchObject({ text: "Make the title shorter\n\nAnd the Q4 numbers", files: [{ id: "plan" }], uploads: [{ nodeId: "node-1" }], asked: null });
  });

  it("is back after the plan's limit, which says where to go on", async () => {
    const { at, drafts } = room();
    server(at, { [IN_CHAT]: refuse(403, "included_spent", "This month's included AI is used up.") });
    const said = vi.spyOn(toast, "error").mockReturnValue(1);
    type(at, boxIn(at, "chat-1").box, "Make the title shorter");
    await vi.waitFor(() => expect(drafts.get("chat-1")).toMatchObject({ text: "Make the title shorter", sending: null }));
    expect(said).toHaveBeenCalledWith("This month's included AI is used up.", expect.objectContaining({ action: expect.objectContaining({ label: "Models" }) }));
  });

  it("is back when a budget refused it, and leaves the field once its person asked to go over it", async () => {
    const { at, drafts } = room();
    server(at, {
      [IN_CHAT]: refuse(403, "budget_spent", "Marketing's budget is spent.", {
        budget: { id: "b1", scope: "team", name: "Marketing" },
        requestable: true,
        month: "2026-11",
        limitCents: 5000,
        spentCents: 5000,
        heldCents: 0,
      }),
    });
    drafts.addFiles("chat-1", [{ id: "plan" }]);
    type(at, boxIn(at, "chat-1").box, "Make the title shorter");
    await vi.waitFor(() => expect(drafts.get("chat-1")).toMatchObject({ text: "Make the title shorter", files: [{ id: "plan" }] }));
    drafts.write("chat-1", "Make the title shorter\n\nAnd the Q4 numbers");
    boxIn(at, "chat-1").box.budgetNote.onAsked!("Make the title shorter");
    expect(drafts.get("chat-1")).toMatchObject({ text: "And the Q4 numbers", files: [] });
  });

  it("steers the agent at work, or waits for its work to end with the other key", async () => {
    const { at } = room();
    loaded(at, chat(at, { agentId: "otterflo" }), [message({ id: "m1", runId: "run-1" })]);
    working(at, "run-1");
    const asked = server(at, { "POST /v1/runs/run-1/messages": () => message({ id: "m2", runId: "run-1" }) });
    const { box } = boxIn(at, "chat-1");
    type(at, box, "Use the Q4 numbers");
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    draftsOf(at.workspaceId).write("chat-1", "Then write it up");
    await vi.waitFor(() => expect(draftsOf(at.workspaceId).get("chat-1").sending).toBeNull());
    box.composer.onSend("follow_up");
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    expect(asked).toEqual([
      ["POST /v1/runs/run-1/messages", { content: "Use the Q4 numbers", attachments: [], agent: OTTERFLO, delivery: "steer" }],
      ["POST /v1/runs/run-1/messages", { content: "Then write it up", attachments: [], agent: OTTERFLO, delivery: "follow_up" }],
    ]);
  });

  it("that waits for a run comes back to the field with its files' names", async () => {
    const { at, drafts } = room();
    server(at, { [IN_CHAT]: refuse(409, "conflict", "An agent is at work here.") });
    drafts.addUploads("chat-1", [upload({ status: "done", nodeId: "node-1", progress: 1 })]);
    type(at, boxIn(at, "chat-1").box, "Make the title shorter");
    await vi.waitFor(() => expect(messageQueue(at.workspaceId).get("chat-1")?.names).toEqual({ "node-1": "screen.png" }));
    expect(drafts.get("chat-1")).toMatchObject({ text: "", uploads: [] });
    drafts.write("chat-1", "And the Q4 numbers");
    boxIn(at, "chat-1").box.editQueued();
    expect(drafts.get("chat-1")).toMatchObject({ text: "Make the title shorter\n\nAnd the Q4 numbers", files: [{ id: "node-1", name: "screen.png" }], cue: true });
    expect(messageQueue(at.workspaceId).get("chat-1")).toBeUndefined();
  });

  it("that waits behind another one comes back by itself, and the other goes on waiting", async () => {
    const { at, drafts } = room();
    const queue = messageQueue(at.workspaceId);
    const add = (content: string, id?: string) => queue.add({ chatId: "chat-1", input: { content, agent: { id: "otterflo" }, ...(id ? { about: { kind: "node", id } } : {}) } });
    add("Make the headline shorter", "design-1");
    add("And tell Sam");
    boxIn(at, "chat-1").box.editQueued(queue.list("chat-1")[1]);
    expect(drafts.get("chat-1")).toMatchObject({ text: "And tell Sam", files: [] });
    expect(queue.list("chat-1").map(({ input }) => input.content)).toEqual(["Make the headline shorter"]);
    queue.remove("chat-1");
  });

  it("that waits for a run brings back the file it was about, whatever page is there by then", async () => {
    const at = workspace({ messageFields: ["about", "answer"] });
    loaded(at, chat(at, { agentId: "otterflo" }), []);
    server(at, { [IN_CHAT]: refuse(409, "conflict", "An agent is at work here.") });
    const about = (id: string): AboutHere => ({ about: { kind: "node", id, label: id }, clear: () => undefined });
    type(at, boxIn(at, "chat-1", { about: about("brief") }).box, "Make it shorter");
    await vi.waitFor(() => expect(messageQueue(at.workspaceId).get("chat-1")?.input.about).toEqual({ kind: "node", id: "brief" }));
    boxIn(at, "chat-1", { about: about("plan") }).box.editQueued();
    expect(draftsOf(at.workspaceId).get("chat-1")).toMatchObject({ text: "Make it shorter", files: [{ id: "brief" }] });
  });
});

describe("a message that can't set out yet", () => {
  it("goes by itself once its files are in", async () => {
    const { at, drafts } = room();
    const asked = server(at);
    drafts.addUploads("chat-1", [upload(), upload({ key: "up-2", name: "notes.pdf" })]);
    type(at, boxIn(at, "chat-1").box, "What is wrong here?");
    await settled();
    expect(asked).toEqual([]);
    expect(drafts.get("chat-1").asked).toEqual({});
    drafts.uploadChanged({ type: "done", key: "up-1", nodeId: "node-1", name: "screen.png" });
    drafts.uploadChanged({ type: "progress", key: "up-2", progress: 0.9 });
    await settled();
    expect(asked).toEqual([]);
    drafts.uploadChanged({ type: "done", key: "up-2", nodeId: "node-2", name: "notes.pdf" });
    await vi.waitFor(() => expect(asked).toEqual([[IN_CHAT, { content: "What is wrong here?", attachments: [{ nodeId: "node-1" }, { nodeId: "node-2" }], agent: OTTERFLO }]]));
  });

  it("stays, for the person to decide, when one of its files fails", async () => {
    const { at, drafts } = room();
    const asked = server(at);
    drafts.addUploads("chat-1", [upload()]);
    const { box } = boxIn(at, "chat-1");
    type(at, box, "What is wrong here?");
    drafts.uploadChanged({ type: "failed", key: "up-1", error: "Too large" });
    await settled();
    expect(asked).toEqual([]);
    expect(drafts.get("chat-1")).toMatchObject({ text: "What is wrong here?", asked: null, uploads: [{ status: "failed", error: "Too large" }] });
    // Sent all the same, it goes without that file.
    box.composer.onSend();
    await vi.waitFor(() => expect(asked).toEqual([[IN_CHAT, { content: "What is wrong here?", attachments: [], agent: OTTERFLO }]]));
  });

  it("goes once there is a connection again", async () => {
    const { at, drafts } = room();
    const asked = server(at);
    connection(false);
    type(at, boxIn(at, "chat-1").box, "Make the title shorter");
    await settled();
    expect(asked).toEqual([]);
    expect(drafts.get("chat-1")).toMatchObject({ text: "Make the title shorter", asked: {} });
    connection(true);
    await vi.waitFor(() => expect(contents(asked)).toEqual(["Make the title shorter"]));
    expect(drafts.get("chat-1").text).toBe("");
  });

  it("goes to its own chat, with what was picked there, when the person is in another one by then", async () => {
    const { at, drafts } = room();
    loaded(at, chat(at, { id: "chat-2", agentId: "codex" }), []);
    const asked = server(at);
    drafts.addUploads("chat-1", [upload()]);
    boxIn(at, "chat-1").box.composer.mode!.onChange("ask");
    boxGoing(at, [
      { chatId: "chat-1", then: (box) => type(at, box, "What is wrong here?") },
      { chatId: "chat-2", then: () => drafts.write("chat-2", "Half a sentence") },
      { chatId: null },
    ]);
    drafts.uploadChanged({ type: "done", key: "up-1", nodeId: "node-1", name: "screen.png" });
    await vi.waitFor(() => expect(asked).toEqual([[IN_CHAT, { content: "What is wrong here?", attachments: [{ nodeId: "node-1" }], agent: { ...OTTERFLO, permissionMode: "ask" } }]]));
    expect(drafts.get("chat-2").text).toBe("Half a sentence");
  });

  const TASKS = ["MKT-12", "MKT-14"].map((id): AboutHere => ({ about: { kind: "task", id, label: id }, clear: () => undefined }));

  it("is about what it was sent about, when the person has another page beside the chat by then", async () => {
    const at = workspace({ messageFields: ["about"] });
    loaded(at, chat(at, { agentId: "otterflo" }), []);
    const drafts = draftsOf(at.workspaceId);
    const asked = server(at);
    drafts.addUploads("chat-1", [upload()]);
    const { boxes } = boxGoing(at, [
      { chatId: "chat-1", page: { about: TASKS[0]! }, then: (box) => type(at, box, "Mark this done") },
      { chatId: "chat-1", page: { about: TASKS[1]! } },
    ]);
    // The words of that message are still in the box, and so is what it is about.
    expect(boxes[1]!.composer.about?.about?.id).toBe("MKT-12");
    drafts.uploadChanged({ type: "done", key: "up-1", nodeId: "node-1", name: "screen.png" });
    await vi.waitFor(() => expect(asked).toEqual([[IN_CHAT, { content: "Mark this done", attachments: [{ nodeId: "node-1" }], about: { kind: "task", id: "MKT-12" }, agent: OTTERFLO }]]));
    // The next one is about the page that is there now.
    expect(boxIn(at, "chat-1", { about: TASKS[1]! }).box.composer.about?.about?.id).toBe("MKT-14");
  });

  it("makes its chat in the folder of the page it was sent from", async () => {
    const { at, drafts } = room();
    const asked = server(at);
    drafts.addUploads("new", [upload()]);
    const { boxes } = boxGoing(at, [{ page: { focusId: MARKETING.id }, then: (box) => type(at, box, "What is wrong here?") }, { page: { focusId: null } }]);
    expect(boxes[1]!.composer.focus?.value?.name).toBe("Marketing");
    drafts.uploadChanged({ type: "done", key: "up-1", nodeId: "node-1", name: "screen.png" });
    await vi.waitFor(() => expect(routes(asked)).toEqual([MAKE, FIRST]));
    expect(asked[0]![1]).toEqual({ title: "What is wrong here?", focusId: MARKETING.id });
  });

  it("doesn't go by itself any more once the person takes away what it is about", async () => {
    const at = workspace({ messageFields: ["about"] });
    loaded(at, chat(at, { agentId: "otterflo" }), []);
    const drafts = draftsOf(at.workspaceId);
    const asked = server(at);
    const cleared: string[] = [];
    const [here, next] = TASKS.map(({ about }): AboutHere => ({ about, clear: () => cleared.push(about!.id) }));
    drafts.addUploads("chat-1", [upload()]);
    // On its own page the page lets go of it too; on another one that page's own thing stays.
    for (const { page, goes } of [{ page: here!, goes: ["MKT-12"] }, { page: next!, goes: [] }]) {
      const { boxes } = boxGoing(at, [{ chatId: "chat-1", page: { about: here! }, then: (box) => type(at, box, "Mark this done") }, { chatId: "chat-1", page: { about: page } }]);
      cleared.length = 0;
      boxes[1]!.composer.about!.clear();
      expect(cleared).toEqual(goes);
      expect(drafts.get("chat-1")).toMatchObject({ text: "Mark this done", asked: null });
      drafts.write("chat-1", "");
    }
    drafts.uploadChanged({ type: "done", key: "up-1", nodeId: "node-1", name: "screen.png" });
    await settled();
    expect(asked).toEqual([]);
  });
});

describe("a new chat's first message", () => {
  it("keeps its words in the field until the chat has them, then the field is empty and the chat opens", async () => {
    const { at, drafts } = room();
    const answer = later<Message>();
    const asked = server(at, { [FIRST]: answer.answer });
    const { box, heard } = boxIn(at, null);
    type(at, box, "Plan the spring sale");
    box.composer.onSend();
    // Nothing changes them on their way.
    drafts.write("new", "Plan the spring");
    expect(drafts.get("new")).toMatchObject({ text: "Plan the spring sale", sending: { held: true } });
    await vi.waitFor(() => expect(routes(asked)).toEqual([MAKE, FIRST]));
    answer.give(message({ id: "m1", chatId: "chat-new" }));
    await vi.waitFor(() => expect(heard).toEqual(["made chat-new", "sent"]));
    expect(drafts.get("new")).toMatchObject({ text: "", sending: null, picks: {}, made: null });
    expect(drafts.get("chat-new")).toMatchObject({ text: "", picks: { agentId: "otterflo" } });
  });

  it("goes to the chat made for it when it is sent again after it failed", async () => {
    const { at, drafts } = room();
    let tries = 0;
    const asked = server(at, { [FIRST]: () => (++tries === 1 ? refuse(500, "server_error", "Try again.")() : message({ id: "m1", chatId: "chat-new" })) });
    type(at, boxIn(at, null, HOME).box, "Plan the spring sale");
    await vi.waitFor(() => expect(drafts.get("home")).toMatchObject({ text: "Plan the spring sale", sending: null, made: { id: "chat-new" } }));
    type(at, boxIn(at, null, HOME).box, "Plan the summer sale");
    await vi.waitFor(() => expect(drafts.get("home").text).toBe(""));
    expect(routes(asked)).toEqual([MAKE, FIRST, "PATCH /v1/chats/chat-new", FIRST]);
    expect(asked[2]![1]).toEqual({ title: "Plan the summer sale" });
  });

  it("pulls nobody back who went somewhere else meanwhile, and says so when it couldn't go", async () => {
    const { at, drafts } = room();
    const answer = later<Message>();
    server(at, { [FIRST]: answer.answer });
    const { heard } = boxGoing(at, [
      { chatId: null, then: (box) => type(at, box, "Plan the spring sale") },
      { chatId: "chat-1", then: () => drafts.write("chat-1", "Half a sentence") },
      { chatId: "chat-1" },
    ]);
    answer.give(message({ id: "m1", chatId: "chat-new" }));
    await vi.waitFor(() => expect(heard).toEqual(["sent"]));
    expect(drafts.get("chat-1").text).toBe("Half a sentence");
    expect(drafts.get("new").text).toBe("");

    const said = vi.spyOn(toast, "error").mockReturnValue(1);
    const failing = later<Message>();
    server(at, { [FIRST]: failing.answer });
    boxGoing(at, [{ chatId: null, then: (box) => type(at, box, "Plan the summer sale") }, { chatId: "chat-1" }]);
    failing.fail(new Error("The server didn't answer"));
    await vi.waitFor(() => expect(said).toHaveBeenCalledWith("Your message didn't go out", { description: "The server didn't answer. Its words are still there." }));
    expect(drafts.get("new").text).toBe("Plan the summer sale");
  });

  it("leaves what is picked meanwhile to the chat it made in the panel, and to the next chat in a box that stays", async () => {
    const shown = (box: ChatComposer) => [box.agent?.id, box.composer.mode!.value, box.composer.picker.effort!.value];
    for (const { options, inChat, next } of [
      { options: {}, inChat: ["codex", "plan_first", "high"], next: ["codex", "auto", "medium"] },
      { options: HOME, inChat: ["otterflo", "ask", "high"], next: ["codex", "plan_first", "medium"] },
    ]) {
      const { at } = room();
      const answer = later<Message>();
      const asked = server(at, { [FIRST]: answer.answer });
      boxIn(at, null, options).box.composer.mode!.onChange("ask");
      boxIn(at, null, options).box.composer.effort!.onChange("high");
      const { box, heard } = boxIn(at, null, options);
      type(at, box, "Plan the spring sale");
      box.composer.mode!.onChange("plan_first");
      pickRow(box, "codex");
      await vi.waitFor(() => expect(routes(asked)).toEqual([MAKE, FIRST]));
      answer.give(message({ id: "m1", chatId: "chat-new" }));
      await vi.waitFor(() => expect(heard).toContain("sent"));
      expect(asked[1]![1]).toMatchObject({ agent: { ...OTTERFLO, permissionMode: "ask", effort: "high" } });
      loaded(at, chat(at, { id: "chat-new", agentId: "otterflo" }), []);
      expect(shown(boxIn(at, "chat-new").box)).toEqual(inChat);
      expect(shown(boxIn(at, null, options).box)).toEqual(next);
    }
  });

  it("gives the chat in the panel the folder picked while it was on its way, and leaves it for the next chat in a box that stays", async () => {
    for (const { options, asks, next } of [
      { options: {}, asks: [["PATCH /v1/chats/chat-new", { focusId: "m" }]], next: null },
      { options: HOME, asks: [], next: "m" },
    ]) {
      const { at } = room();
      const answer = later<Message>();
      const asked = server(at, { [FIRST]: answer.answer });
      const { box, heard } = boxIn(at, null, options);
      type(at, box, "Plan the spring sale");
      box.composer.focus!.onChange(MARKETING);
      await vi.waitFor(() => expect(routes(asked)).toEqual([MAKE, FIRST]));
      answer.give(message({ id: "m1", chatId: "chat-new" }));
      await vi.waitFor(() => expect(heard).toContain("sent"));
      expect(asked.slice(2)).toEqual(asks);
      expect(boxIn(at, null, options).box.composer.focus!.value?.id ?? null).toBe(next);
    }
  });

  it("takes the folder picked after its files made the chat, before its first run", async () => {
    const { at, drafts } = room();
    const asked = server(at);
    const { box } = boxIn(at, null);
    drafts.addUploads("new", [upload({ status: "done", nodeId: "node-1", progress: 1 })]);
    await box.composer.chatFor();
    box.composer.focus!.onChange(MARKETING);
    type(at, boxIn(at, null).box, "What is wrong here?");
    await vi.waitFor(() => expect(routes(asked)).toEqual([MAKE, "PATCH /v1/chats/chat-new", "PATCH /v1/chats/chat-new", FIRST]));
    expect(asked.map(([, body]) => body).slice(0, 3)).toEqual([{}, { title: "What is wrong here?" }, { focusId: "m" }]);
  });

  it("keeps its words, and says why, when the chat that held its files was deleted", async () => {
    const { at, drafts } = room();
    const asked = server(at, { "PATCH /v1/chats/chat-new": refuse(404, "not_found", "No such chat.") });
    const { box } = boxIn(at, null);
    drafts.addUploads("new", [upload({ status: "done", nodeId: "node-1", progress: 1 })]);
    await box.composer.chatFor();
    type(at, box, "What is wrong here?");
    await vi.waitFor(() => expect(drafts.get("new")).toMatchObject({ text: "What is wrong here?", sending: null, made: null, uploads: [{ status: "failed", error: "The chat that held this file was deleted. Add it again." }] }));
    expect(routes(asked)).toEqual([MAKE, "PATCH /v1/chats/chat-new"]);
  });
});
