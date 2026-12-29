import { describe, expect, it } from "vitest";
import { MessageQueue, type QueuedMessage } from "../queue";

const message = (content: string, attachments: string[] = []): QueuedMessage => ({
  chatId: "chat-1",
  input: { content, attachments: attachments.map((nodeId) => ({ nodeId })), agent: { id: "otterflo" } },
});

describe("messages sent while an agent works", () => {
  it("waits as one message, joined in order, with each file once", () => {
    const queue = new MessageQueue();
    queue.add(message("Then summarize it.", ["plan"]));
    queue.add(message("And mail it to Sam.", ["plan", "brief"]));
    expect(queue.get("chat-1")?.input).toEqual({
      content: "Then summarize it.\n\nAnd mail it to Sam.",
      attachments: [{ nodeId: "plan" }, { nodeId: "brief" }],
      agent: { id: "otterflo" },
    });
  });

  it("is taken once to send, and put back with the reason when sending fails", () => {
    const queue = new MessageQueue();
    queue.add(message("Then summarize it."));
    const taken = queue.take("chat-1");
    expect(taken?.input.content).toBe("Then summarize it.");
    expect(queue.take("chat-1")).toBeUndefined();
    queue.restore(taken!, { error: "Can't reach Otterflo." });
    expect(queue.get("chat-1")?.error).toBe("Can't reach Otterflo.");
  });

  it("joins a message taken to send with one queued meanwhile, the taken one first, never dropping either", () => {
    const queue = new MessageQueue();
    queue.add(message("Then summarize it.", ["plan"]));
    const taken = queue.take("chat-1")!;
    queue.add({ ...message("And mail it to Sam.", ["brief"]), input: { ...message("And mail it to Sam.", ["brief"]).input, agent: { id: "opencode" } } });
    queue.restore(taken, { attempts: 1, waitFor: "run-9" });
    expect(queue.get("chat-1")).toEqual({
      chatId: "chat-1",
      input: {
        content: "Then summarize it.\n\nAnd mail it to Sam.",
        attachments: [{ nodeId: "plan" }, { nodeId: "brief" }],
        // The newer choice of agent wins.
        agent: { id: "opencode" },
      },
      attempts: 1,
      waitFor: "run-9",
    });
  });

  it("keeps the wait when more is added to a message that waits for a run", () => {
    const queue = new MessageQueue();
    queue.add(message("Then summarize it."));
    queue.restore(queue.take("chat-1")!, { attempts: 2, waitFor: "run-9" });
    queue.add(message("And mail it to Sam."));
    expect(queue.get("chat-1")).toMatchObject({ attempts: 2, waitFor: "run-9" });
  });

  it("survives a reload through its storage", () => {
    let saved: QueuedMessage[] = [];
    const storage = { load: () => saved, save: (messages: QueuedMessage[]) => void (saved = messages) };
    new MessageQueue(storage).add(message("Then summarize it."));
    expect(new MessageQueue(storage).get("chat-1")?.input.content).toBe("Then summarize it.");
  });
});

describe("messages about different things", () => {
  const about = (content: string, id: string | null): QueuedMessage => {
    const { chatId, input } = message(content);
    return { chatId, input: { ...input, ...(id ? { about: { kind: "node", id } } : {}) } };
  };
  const waiting = (queue: MessageQueue) => queue.list("chat-1").map(({ input }) => [input.about?.id ?? null, input.content]);

  it("wait one after the other, and one more joins the last when it is about the same", () => {
    const queue = new MessageQueue();
    queue.add(about("Make the headline shorter.", "design-1"));
    queue.add(about("Fix the numbers.", "sheet-1"));
    queue.add(about("All of them.", "sheet-1"));
    queue.add(about("Then tell Sam.", null));
    expect(waiting(queue)).toEqual([
      ["design-1", "Make the headline shorter."],
      ["sheet-1", "Fix the numbers.\n\nAll of them."],
      [null, "Then tell Sam."],
    ]);
    // The next one to go is the first written; the others wait for its run.
    expect(queue.take("chat-1")?.input.content).toBe("Make the headline shorter.");
    expect(queue.get("chat-1")?.input.about).toEqual({ kind: "node", id: "sheet-1" });
  });

  it("don't join either when the first comes back: it goes first again", () => {
    const queue = new MessageQueue();
    queue.add(about("Make the headline shorter.", "design-1"));
    const taken = queue.take("chat-1")!;
    queue.add(about("Fix the numbers.", "sheet-1"));
    queue.restore(taken, { attempts: 1, waitFor: "run-9" });
    expect(waiting(queue)).toEqual([["design-1", "Make the headline shorter."], ["sheet-1", "Fix the numbers."]]);
    expect(queue.get("chat-1")).toMatchObject({ attempts: 1, waitFor: "run-9" });
    // Taken away, the next one shows.
    queue.remove("chat-1");
    expect(waiting(queue)).toEqual([["sheet-1", "Fix the numbers."]]);
    queue.remove("chat-1");
    expect(queue.get("chat-1")).toBeUndefined();
  });

  it("can each be taken away, wherever they stand", () => {
    const queue = new MessageQueue();
    for (const [content, id] of [["Make the headline shorter.", "design-1"], ["Fix the numbers.", "sheet-1"], ["Then tell Sam.", null]] as const) queue.add(about(content, id));
    const [, second] = queue.list("chat-1");
    queue.remove("chat-1", second);
    expect(waiting(queue)).toEqual([["design-1", "Make the headline shorter."], [null, "Then tell Sam."]]);
    // One that has gone out, or changed, meanwhile takes nothing else with it.
    queue.remove("chat-1", second);
    expect(waiting(queue)).toHaveLength(2);
  });

  it("are all there after a reload, in their order, and keep their files' names", () => {
    let saved: QueuedMessage[] = [];
    const storage = { load: () => saved, save: (messages: QueuedMessage[]) => void (saved = messages) };
    const queue = new MessageQueue(storage);
    queue.add({ ...about("Look at this.", "design-1"), names: { "up-1": "Screenshot.png" } });
    queue.add(about("Fix the numbers.", "sheet-1"));
    const again = new MessageQueue(storage);
    expect(waiting(again)).toEqual([["design-1", "Look at this."], ["sheet-1", "Fix the numbers."]]);
    expect(again.get("chat-1")?.names).toEqual({ "up-1": "Screenshot.png" });
  });
});
