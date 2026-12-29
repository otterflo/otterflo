import { afterEach, describe, expect, it, vi } from "vitest";
import { setStoragePerson } from "@/lib/person-storage";
import { type DraftSender, DraftStore, type DraftStorage, draftsOf, fromStored, holdsMessage, isBlank, joinWords, NEW_CHAT_DRAFT, picksSince, ridingFiles, roomIn, toStored } from "../drafts";
import { type ChatUpload, MAX_ATTACHMENTS } from "../uploads";

/*
 * What a person wrote and hasn't sent (../drafts.ts): kept through every move, back after a message
 * that couldn't go, and never sent twice.
 */

const upload = (change: Partial<ChatUpload> = {}): ChatUpload => ({
  key: "up-1",
  name: "screen.png",
  size: 1200,
  type: "image/png",
  preview: "blob:1",
  status: "done",
  progress: 1,
  nodeId: "node-1",
  error: null,
  ...change,
});

/** A page's storage, which another page load reads. */
function session() {
  const kept = new Map<string, string>();
  const storage: DraftStorage = {
    load: (key) => (kept.has(key) ? (JSON.parse(kept.get(key)!) as unknown) : null),
    save: (key, draft) => void (draft ? kept.set(key, JSON.stringify(draft)) : kept.delete(key)),
    keys: () => [...kept.keys()],
  };
  return { kept, storage };
}

describe("a draft", () => {
  it("is kept for each chat and for a new one, through five moves", () => {
    const drafts = new DraftStore();
    drafts.write("chat-1", "Make the title shorter");
    drafts.write("chat-2", "And the Q4 numbers");
    drafts.write(NEW_CHAT_DRAFT, "Plan the spring sale");
    drafts.addFiles(NEW_CHAT_DRAFT, [{ id: "file-1", name: "budget.csv" }]);
    // To a file, another chat, a new one, Home and back: the box asks for each one's own again.
    for (const [key, words] of [
      ["chat-2", "And the Q4 numbers"],
      ["home", ""],
      [NEW_CHAT_DRAFT, "Plan the spring sale"],
      ["chat-3", ""],
      ["chat-1", "Make the title shorter"],
    ] as const)
      expect(drafts.get(key).text).toBe(words);
    expect(drafts.get(NEW_CHAT_DRAFT).files).toEqual([{ id: "file-1", name: "budget.csv" }]);
  });

  it("is there after a reload, with its finished uploads and what was picked, and gone once it is empty", () => {
    const { kept, storage } = session();
    const drafts = new DraftStore(storage);
    drafts.write("chat-1", "Make the title shorter");
    drafts.addUploads("chat-1", [upload(), upload({ key: "up-2", status: "uploading", progress: 0.4, nodeId: null })]);
    drafts.pick("chat-1", { agentId: "codex", mode: "ask", folder: null });
    const again = new DraftStore(storage).get("chat-1");
    expect(again.text).toBe("Make the title shorter");
    // The thumbnail lived with the page, and an upload can't go on without it.
    expect(again.uploads).toEqual([upload({ preview: null })]);
    expect(again.picks).toEqual({ agentId: "codex", mode: "ask", folder: null });
    drafts.uploadChanged({ type: "remove", key: "up-1" });
    drafts.uploadChanged({ type: "remove", key: "up-2" });
    drafts.write("chat-1", "");
    expect(kept.size).toBe(0);
  });

  it("reads as empty when what is stored can't be read", () => {
    expect(isBlank(fromStored(null))).toBe(true);
    expect(isBlank(fromStored(["x"]))).toBe(true);
    expect(fromStored({ text: 4, files: "no", uploads: [{ key: "a" }], picks: { mode: "banana", effort: "x", folder: { id: 1 } }, made: { id: 2 } })).toMatchObject({
      text: "",
      files: [],
      uploads: [],
      picks: {},
      made: null,
    });
  });

  it("belongs to one person: someone else signing in in the same tab starts from their own", () => {
    setStoragePerson("u-alex");
    draftsOf("ws-1").write("chat-1", "For Sam only");
    setStoragePerson("u-sam");
    expect(draftsOf("ws-1").get("chat-1").text).toBe("");
    setStoragePerson("u-alex");
    expect(draftsOf("ws-1").get("chat-1").text).toBe("For Sam only");
    draftsOf("ws-1").write("chat-1", "");
    setStoragePerson(null);
  });

  it("tells the boxes that show it, and nobody after they left", () => {
    const drafts = new DraftStore();
    const heard = vi.fn();
    const stop = drafts.subscribe(heard);
    drafts.write("chat-1", "a");
    // The same words again are no change.
    drafts.write("chat-1", "a");
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    drafts.write("chat-1", "b");
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("a message on its way", () => {
  it("leaves the field for the next one, and goes once however often Enter is pressed", () => {
    const drafts = new DraftStore();
    drafts.write("chat-1", "Draft the launch email");
    expect(drafts.take("chat-1", { held: false })?.text).toBe("Draft the launch email");
    expect(drafts.get("chat-1").text).toBe("");
    expect(drafts.take("chat-1", { held: false })).toBeNull();
    // The same words again are a message of their own.
    drafts.write("chat-1", "Draft the launch email");
    expect(drafts.take("chat-1", { held: false })).toBeNull();
    drafts.sent("chat-1");
    expect(drafts.get("chat-1").text).toBe("Draft the launch email");
    expect(drafts.take("chat-1", { held: false })?.text).toBe("Draft the launch email");
  });

  it("doesn't go without words, or before its files are in; one that failed doesn't hold it", () => {
    const drafts = new DraftStore();
    drafts.write("chat-1", "  \n ");
    expect(drafts.take("chat-1", { held: false })).toBeNull();
    drafts.write("chat-1", "What is wrong here?");
    drafts.addUploads("chat-1", [upload({ status: "uploading", progress: 0.2, nodeId: null })]);
    expect(drafts.take("chat-1", { held: false })).toBeNull();
    drafts.uploadChanged({ type: "failed", key: "up-1", error: "This file is too large to upload." });
    expect(drafts.take("chat-1", { held: false })?.text).toBe("What is wrong here?");
  });

  it("comes back before what was typed since, with its files, when it couldn't go", () => {
    const drafts = new DraftStore();
    drafts.write("chat-1", "Draft the launch email");
    drafts.addFiles("chat-1", [{ id: "file-1" }]);
    drafts.addUploads("chat-1", [upload()]);
    drafts.take("chat-1", { held: false });
    drafts.write("chat-1", "Shorter, please");
    drafts.addFiles("chat-1", [{ id: "file-1" }, { id: "file-2" }]);
    drafts.giveBack("chat-1");
    expect(drafts.get("chat-1")).toMatchObject({
      text: "Draft the launch email\n\nShorter, please",
      files: [{ id: "file-1" }, { id: "file-2" }],
      uploads: [upload()],
      sending: null,
    });
    // Nothing on its way: nothing to give back.
    drafts.giveBack("chat-1");
    expect(drafts.get("chat-1").text).toBe("Draft the launch email\n\nShorter, please");
  });

  it("is stored until the API has it, so a reload in between loses nothing", () => {
    const { storage } = session();
    const drafts = new DraftStore(storage);
    drafts.write("chat-1", "Draft the launch email");
    drafts.take("chat-1", { held: false });
    drafts.write("chat-1", "Shorter, please");
    expect(new DraftStore(storage).get("chat-1").text).toBe("Draft the launch email\n\nShorter, please");
    drafts.sent("chat-1");
    expect(new DraftStore(storage).get("chat-1").text).toBe("Shorter, please");
  });

  it("stays in the field when it makes the chat, and nothing changes it there", () => {
    const { storage } = session();
    const drafts = new DraftStore(storage);
    drafts.write("home", "Plan the spring sale");
    drafts.take("home", { held: true });
    drafts.write("home", "Something else");
    expect(drafts.get("home").text).toBe("Plan the spring sale");
    expect(new DraftStore(storage).get("home").text).toBe("Plan the spring sale");
    drafts.giveBack("home");
    expect(drafts.get("home")).toMatchObject({ text: "Plan the spring sale", sending: null });
  });

  it("lets go of its thumbnails only once it went", () => {
    const letGo = vi.fn();
    const drafts = new DraftStore(undefined, letGo);
    drafts.write("chat-1", "What is wrong here?");
    drafts.addUploads("chat-1", [upload()]);
    drafts.take("chat-1", { held: false });
    drafts.giveBack("chat-1");
    expect(letGo).not.toHaveBeenCalled();
    drafts.take("chat-1", { held: false });
    drafts.sent("chat-1");
    expect(letGo).toHaveBeenCalledWith(upload());
  });
});

describe("a message that waits", () => {
  /** A box that sends when it may, and what it was asked to send. */
  function sender(drafts: DraftStore, key: string) {
    const box = { free: true, went: [] as Array<string | undefined> };
    const send: DraftSender = {
      free: () => box.free,
      send: (delivery) => {
        box.went.push(delivery);
        drafts.take(key, { held: false });
      },
    };
    drafts.sendWith(key, send);
    return box;
  }

  it("goes at once when nothing holds it, and never without words", () => {
    const drafts = new DraftStore();
    const box = sender(drafts, "chat-1");
    drafts.ask("chat-1");
    expect(drafts.get("chat-1").asked).toBeNull();
    drafts.write("chat-1", "Make the title shorter");
    drafts.ask("chat-1", "follow_up");
    expect(box.went).toEqual(["follow_up"]);
    expect(drafts.get("chat-1")).toMatchObject({ text: "", asked: null, sending: { text: "Make the title shorter" } });
  });

  it("goes once what held it is over: the message before it, its files, the box that loads", () => {
    const drafts = new DraftStore();
    const box = sender(drafts, "chat-1");
    drafts.write("chat-1", "Make the title shorter");
    drafts.ask("chat-1");
    drafts.write("chat-1", "And the Q4 numbers");
    drafts.addUploads("chat-1", [upload({ status: "uploading", nodeId: null })]);
    drafts.ask("chat-1");
    box.free = false;
    drafts.sent("chat-1");
    drafts.uploadChanged({ type: "done", key: "up-1", nodeId: "node-1", name: "screen.png" });
    expect(box.went).toHaveLength(1);
    box.free = true;
    drafts.retry();
    expect(box.went).toHaveLength(2);
    expect(drafts.get("chat-1").sending).toMatchObject({ text: "And the Q4 numbers", uploads: [{ nodeId: "node-1" }] });
  });

  it("stays when it changes, one of its files fails, or nobody can send it any more", () => {
    const change: Array<(drafts: DraftStore) => void> = [
      (drafts) => drafts.write("chat-1", "Make the title much shorter"),
      (drafts) => drafts.addFiles("chat-1", [{ id: "file-1" }]),
      (drafts) => drafts.uploadChanged({ type: "failed", key: "up-1", error: "Too large" }),
      (drafts) => drafts.uploadChanged({ type: "remove", key: "up-1" }),
      (drafts) => drafts.unask("chat-1"),
    ];
    for (const change_ of change) {
      const drafts = new DraftStore();
      const box = sender(drafts, "chat-1");
      drafts.write("chat-1", "Make the title shorter");
      drafts.addUploads("chat-1", [upload({ status: "uploading", nodeId: null })]);
      drafts.ask("chat-1");
      expect(drafts.get("chat-1").asked).not.toBeNull();
      change_(drafts);
      expect(drafts.get("chat-1").asked).toBeNull();
      drafts.retry();
      expect(box.went).toEqual([]);
    }
  });

  it("goes along to its chat when that is opened before it went", () => {
    const drafts = new DraftStore();
    drafts.keepMade("home", { id: "chat-early", folderId: null });
    drafts.write("home", "What is wrong here?");
    drafts.addUploads("home", [upload({ status: "uploading", nodeId: null })]);
    drafts.ask("home");
    drafts.arrive("chat-early");
    const box = sender(drafts, "chat-early");
    drafts.uploadChanged({ type: "done", key: "up-1", nodeId: "node-1", name: "screen.png" });
    expect(box.went).toHaveLength(1);
  });
});

describe("words the page suggests", () => {
  it("are the page's until the person changes them: not stored, and gone with the page", () => {
    const { kept, storage } = session();
    const drafts = new DraftStore(storage);
    drafts.suggest("home", "Collect this month's receipts");
    expect(drafts.get("home")).toMatchObject({ text: "Collect this month's receipts", suggested: true });
    expect(isBlank(drafts.get("home"))).toBe(true);
    expect(kept.size).toBe(0);
    drafts.leave("home");
    expect(drafts.get("home")).toMatchObject({ text: "", suggested: false });

    drafts.suggest("home", "Collect this month's receipts");
    drafts.write("home", "Collect this month's receipts from Sam");
    drafts.leave("home");
    expect(drafts.get("home")).toMatchObject({ text: "Collect this month's receipts from Sam", suggested: false });
    expect(kept.size).toBe(1);
  });

  it("go out as they are when the person sends them, and take the place of the last ones", () => {
    const drafts = new DraftStore();
    drafts.suggest("home", "Collect this month's receipts");
    drafts.suggest("home", "Plan next week");
    expect(drafts.take("home", { held: true })?.text).toBe("Plan next week");
    // They are the person's now, and nothing changes them on their way.
    drafts.suggest("home", "Collect this month's receipts");
    expect(drafts.get("home")).toMatchObject({ text: "Plan next week", suggested: false });
  });

  it("stay a suggestion when a file is added to them", () => {
    const drafts = new DraftStore();
    drafts.suggest("home", "Collect this month's receipts");
    drafts.put("home", { files: [{ id: "file-1" }] }, "last");
    expect(drafts.get("home").suggested).toBe(true);
    drafts.put("home", { text: "Use Gmail" }, "last");
    expect(drafts.get("home")).toMatchObject({ text: "Collect this month's receipts\n\nUse Gmail", suggested: false });
  });
});

describe("what goes along", () => {
  it("is as many files as a message takes, beside its uploads and the thing it is about, which isn't among them", () => {
    const files = Array.from({ length: MAX_ATTACHMENTS + 5 }, (_, at) => ({ id: `file-${at}` }));
    expect(ridingFiles({ files, uploads: [] })).toHaveLength(MAX_ATTACHMENTS);
    expect(ridingFiles({ files, uploads: [upload(), upload({ key: "up-2" })] })).toHaveLength(MAX_ATTACHMENTS - 2);
    const riding = ridingFiles({ files, uploads: [upload()] }, "file-0");
    expect(riding).toHaveLength(MAX_ATTACHMENTS - 2);
    expect(riding[0]).toEqual({ id: "file-1" });
  });

  it("leaves room for as many more as a message takes, the thing it is about counted", () => {
    const three = { files: [{ id: "brief" }, { id: "prices" }], uploads: [upload()] };
    expect(roomIn(three, null)).toBe(MAX_ATTACHMENTS - 3);
    expect(roomIn(three, "poster")).toBe(MAX_ATTACHMENTS - 4);
    const many = Array.from({ length: MAX_ATTACHMENTS + 5 }, (_, at) => ({ id: `file-${at}` }));
    expect(roomIn({ files: ridingFiles({ files: many, uploads: [] }, "poster"), uploads: [] }, "poster")).toBe(0);
    expect(roomIn({ files: many, uploads: [] }, null)).toBe(0);
  });

  it("is a message in the box as soon as anything of it is there, also on its way or being said", () => {
    const nothing = { text: "", files: [], uploads: [], sending: null };
    expect(holdsMessage(nothing, false)).toBe(false);
    for (const change of [{ text: " " }, { files: [{ id: "brief" }] }, { uploads: [upload({ status: "uploading" })] }, { sending: { text: "Ship it", files: [], uploads: [], held: false } }]) {
      expect(holdsMessage({ ...nothing, ...change }, false)).toBe(true);
    }
    expect(holdsMessage(nothing, true)).toBe(true);
  });

  it("tells what was picked since a message set out from what went with it", () => {
    expect(picksSince({ mode: "ask", effort: "high" }, { effort: "high" })).toEqual({ mode: "ask" });
    // All folders is a pick too, and so is what is taken back.
    expect(picksSince({ folder: null, mode: "auto" }, { mode: "ask" })).toEqual({ folder: null, mode: "auto" });
    expect(picksSince({}, { mode: "ask" })).toEqual({});
  });
});

describe("a new chat's first message, once it made the chat", () => {
  it("leaves the next new chat on the defaults, and its agent and effort with the chat", () => {
    const drafts = new DraftStore();
    drafts.write(NEW_CHAT_DRAFT, "Plan the spring sale");
    drafts.pick(NEW_CHAT_DRAFT, { agentId: "codex", effort: "high", mode: "ask", myFiles: true, folder: { kind: "team", id: "root-1", name: "Marketing", path: "/Marketing", teamId: "t1" } });
    const went = drafts.get(NEW_CHAT_DRAFT).picks;
    drafts.take(NEW_CHAT_DRAFT, { held: true });
    expect(drafts.madeChat(NEW_CHAT_DRAFT, "chat-9", { went, answers: { agentId: "codex", effort: "high" }, goesOn: true })).toEqual({});
    expect(drafts.get(NEW_CHAT_DRAFT)).toMatchObject({ text: "", picks: {}, made: null, sending: null });
    expect(drafts.get("chat-9")).toMatchObject({ text: "", picks: { agentId: "codex", effort: "high" } });
  });

  it("made from somewhere else, takes along what was being written here", () => {
    const drafts = new DraftStore();
    drafts.write(NEW_CHAT_DRAFT, "Plan the spring sale");
    drafts.madeChat(NEW_CHAT_DRAFT, "chat-9", { went: {}, answers: {}, goesOn: true });
    expect(drafts.get("chat-9").text).toBe("Plan the spring sale");
    expect(isBlank(drafts.get(NEW_CHAT_DRAFT))).toBe(true);
  });

  it("carries what came in meanwhile over to the chat, not the message that went", () => {
    const drafts = new DraftStore();
    drafts.write(NEW_CHAT_DRAFT, "Plan the spring sale");
    drafts.addFiles(NEW_CHAT_DRAFT, [{ id: "file-1" }]);
    drafts.take(NEW_CHAT_DRAFT, { held: true });
    drafts.put(NEW_CHAT_DRAFT, { files: [{ id: "file-2", name: "brief.md" }] }, "last");
    drafts.put(NEW_CHAT_DRAFT, { text: "Use Gmail to " }, "last");
    drafts.madeChat(NEW_CHAT_DRAFT, "chat-9", { went: {}, answers: {}, goesOn: true });
    expect(drafts.get("chat-9")).toMatchObject({ text: "Use Gmail to ", files: [{ id: "file-2", name: "brief.md" }], cue: true });
    expect(isBlank(drafts.get(NEW_CHAT_DRAFT))).toBe(true);
  });
});

describe("the chat made for a new chat's files", () => {
  it("is made once for files that come together, and again after a failed try", async () => {
    const drafts = new DraftStore();
    let tries = 0;
    const make = async () => {
      if (++tries === 1) throw new Error("Try again.");
      return { id: "chat-early", folderId: null };
    };
    await expect(Promise.all([drafts.chatFor("home", make), drafts.chatFor("home", make)])).rejects.toThrow("Try again.");
    expect(tries).toBe(1);
    expect(await Promise.all([drafts.chatFor("home", make), drafts.chatFor("home", make)])).toEqual([
      { id: "chat-early", folderId: null },
      { id: "chat-early", folderId: null },
    ]);
    expect(tries).toBe(2);
    expect(await drafts.madeFor("home")).toEqual({ id: "chat-early", folderId: null });
  });

  it("takes the message with it when it is opened from the list instead", async () => {
    const drafts = new DraftStore();
    await drafts.chatFor("home", async () => ({ id: "chat-early", folderId: null }));
    drafts.write("home", "What is wrong here?");
    drafts.addUploads("home", [upload()]);
    drafts.pick("home", { effort: "max", mode: "ask" });
    expect(drafts.arrive("chat-1")).toBeNull();
    // Its mode is kept where a chat's modes are: the box does that with the answer.
    expect(drafts.arrive("chat-early")).toEqual({ effort: "max", mode: "ask" });
    expect(drafts.arrive("chat-early")).toBeNull();
    expect(drafts.get("chat-early")).toMatchObject({ text: "What is wrong here?", uploads: [upload()], picks: { effort: "max" } });
    expect(drafts.get("home")).toMatchObject({ text: "", uploads: [], made: null });
    // An upload that ends after the move finds its chip.
    drafts.addUploads("chat-early", [upload({ key: "up-2", status: "uploading", nodeId: null })]);
    drafts.uploadChanged({ type: "done", key: "up-2", nodeId: "node-2", name: "screen 2.png" });
    expect(drafts.get("chat-early").uploads[1]).toMatchObject({ status: "done", nodeId: "node-2", name: "screen 2.png" });
  });

  it("takes it too when the page was loaded again in between, straight into that chat", async () => {
    const { storage } = session();
    const before = new DraftStore(storage);
    await before.chatFor("home", async () => ({ id: "chat-early", folderId: null }));
    before.write("home", "What is wrong here?");
    before.addUploads("home", [upload()]);
    const drafts = new DraftStore(storage);
    drafts.arrive("chat-early");
    expect(drafts.get("chat-early")).toMatchObject({ text: "What is wrong here?", uploads: [upload({ preview: null })] });
    // What is written on Home next is for another chat.
    expect(drafts.get("home")).toMatchObject({ text: "", uploads: [], made: null });
    expect(new DraftStore(storage).get("home").made).toBeNull();
  });

  it("says so on the files when it was deleted", () => {
    const drafts = new DraftStore();
    drafts.keepMade("home", { id: "chat-early", folderId: null });
    drafts.write("home", "What is wrong here?");
    drafts.addUploads("home", [upload()]);
    drafts.take("home", { held: true });
    drafts.forgetMade("home", "The chat that held this file was deleted. Add it again.");
    drafts.giveBack("home");
    expect(drafts.get("home")).toMatchObject({ made: null, text: "What is wrong here?" });
    expect(drafts.get("home").uploads[0]).toMatchObject({ status: "failed", nodeId: null, error: "The chat that held this file was deleted. Add it again." });
  });
});

describe("words from another part of the app", () => {
  it("join what is typed already, and ask for the focus once", () => {
    const drafts = new DraftStore();
    drafts.write("chat-1", "Shorter, please");
    drafts.put("chat-1", { text: "Draft the launch email", files: [{ id: "file-1" }] }, "first");
    expect(drafts.get("chat-1")).toMatchObject({ text: "Draft the launch email\n\nShorter, please", files: [{ id: "file-1" }], cue: true });
    drafts.cueTaken("chat-1");
    expect(drafts.get("chat-1").cue).toBe(false);
    drafts.put(NEW_CHAT_DRAFT, { text: "Use Gmail to " }, "last");
    // The space it ends with is where the person goes on.
    expect(drafts.get(NEW_CHAT_DRAFT).text).toBe("Use Gmail to ");
  });

  it("give the focus to a box that isn't on screen yet, with nothing put in it", () => {
    const drafts = new DraftStore();
    drafts.write("chat-1", "Shorter, please");
    drafts.focus("chat-1");
    drafts.focus("chat-2");
    expect(drafts.get("chat-1")).toMatchObject({ text: "Shorter, please", cue: true });
    expect(drafts.get("chat-2")).toMatchObject({ text: "", cue: true });
    drafts.cueTaken("chat-2");
    expect(drafts.get("chat-2").cue).toBe(false);
  });

  it("a message that went another way leaves the field, and what was typed after it stays", () => {
    const drafts = new DraftStore();
    drafts.write("chat-1", "Check the plan again\n\nAnd the numbers");
    drafts.addFiles("chat-1", [{ id: "file-1" }, { id: "file-2" }]);
    drafts.release("chat-1", "Check the plan again", ["file-1"]);
    expect(drafts.get("chat-1")).toMatchObject({ text: "And the numbers", files: [{ id: "file-2" }] });
    // Not a message that only starts the same.
    drafts.write("chat-1", "High five");
    drafts.release("chat-1", "Hi", []);
    expect(drafts.get("chat-1").text).toBe("High five");
    drafts.release("chat-1", "High five", ["file-2"]);
    expect(isBlank(drafts.get("chat-1"))).toBe(true);
  });

  it("joins two pieces of writing with a line between them", () => {
    expect(joinWords("", "b")).toBe("b");
    expect(joinWords("a", " ")).toBe("a");
    expect(joinWords("a \n", "\n b")).toBe("a\n\nb");
  });
});

describe("leaving a new chat", () => {
  it("forgets what was picked when nothing is written, and keeps it with the words otherwise", () => {
    const drafts = new DraftStore();
    drafts.pick(NEW_CHAT_DRAFT, { mode: "plan_first" });
    drafts.leave(NEW_CHAT_DRAFT);
    expect(drafts.get(NEW_CHAT_DRAFT).picks).toEqual({});
    drafts.write(NEW_CHAT_DRAFT, "Move the old files");
    drafts.pick(NEW_CHAT_DRAFT, { mode: "plan_first" });
    drafts.leave(NEW_CHAT_DRAFT);
    expect(drafts.get(NEW_CHAT_DRAFT).picks).toEqual({ mode: "plan_first" });
  });

  it("stores no picks alone", () => {
    const drafts = new DraftStore();
    drafts.pick(NEW_CHAT_DRAFT, { mode: "ask" });
    expect(toStored(drafts.get(NEW_CHAT_DRAFT))).toBeNull();
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("where this tab keeps them", () => {
  it("finds a new chat's words among everything else in the session, and only this workspace's", () => {
    const session: Record<string, string> = { "otterflo.live.tab": "t1", "otterflo.chats.draft.ws-other.home": JSON.stringify({ text: "Theirs", made: { id: "chat-early", folderId: null } }) };
    vi.stubGlobal(
      "sessionStorage",
      Object.assign(Object.create({ getItem: (key: string) => session[key] ?? null, setItem: (key: string, value: string) => void (session[key] = value), removeItem: (key: string) => void delete session[key] }), session),
    );
    expect(draftsOf("ws-keys").arrive("chat-early")).toBeNull();
    expect(draftsOf("ws-other").arrive("chat-early")).toEqual({});
    expect(draftsOf("ws-other").get("chat-early").text).toBe("Theirs");
  });

  it("keeps nothing there of someone who has signed out", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) });
    setStoragePerson("u-alex");
    const drafts = draftsOf("ws-out");
    drafts.write("chat-1", "Half a sentence");
    expect(kept.size).toBe(1);
    kept.clear();
    setStoragePerson(null);
    // A message of theirs that was on its way comes back.
    drafts.write("chat-1", "Half a sentence, and more");
    expect(kept.size).toBe(0);
  });

  it("goes on without a session to keep them in, and when it is full", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("off");
      },
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => undefined,
    });
    const drafts = draftsOf("ws-off");
    drafts.write("chat-1", "Still here");
    expect(drafts.get("chat-1").text).toBe("Still here");
  });
});
