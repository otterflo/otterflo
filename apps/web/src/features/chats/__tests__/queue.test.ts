import { describe, expect, it } from "vitest";
import { MessageQueue, type QueuedMessage } from "../queue";

const message = (content: string, attachments: string[] = []): QueuedMessage => ({
  chatId: "chat-1",
  input: { content, attachments: attachments.map((nodeId) => ({ nodeId })), agent: { id: "otterflo" } },
});

describe("messages sent while an agent works", () => {
  it("waits as one message, joined in order, with each file once", () => {
    const queue = new MessageQueue();
    queue.add(message("Then summarise it.", ["plan"]));
    queue.add(message("And mail it to Sam.", ["plan", "brief"]));
    expect(queue.get("chat-1")?.input).toEqual({
      content: "Then summarise it.\n\nAnd mail it to Sam.",
      attachments: [{ nodeId: "plan" }, { nodeId: "brief" }],
      agent: { id: "otterflo" },
    });
  });

  it("is taken once to send, and put back with the reason when sending fails", () => {
    const queue = new MessageQueue();
    queue.add(message("Then summarise it."));
    const taken = queue.take("chat-1");
    expect(taken?.input.content).toBe("Then summarise it.");
    expect(queue.take("chat-1")).toBeUndefined();
    queue.restore(taken!, { error: "Can't reach Otterflo." });
    expect(queue.get("chat-1")?.error).toBe("Can't reach Otterflo.");
  });

  it("joins a message taken to send with one queued meanwhile, the taken one first, never dropping either", () => {
    const queue = new MessageQueue();
    queue.add(message("Then summarise it.", ["plan"]));
    const taken = queue.take("chat-1")!;
    queue.add({ ...message("And mail it to Sam.", ["brief"]), input: { ...message("And mail it to Sam.", ["brief"]).input, agent: { id: "opencode" } } });
    queue.restore(taken, { attempts: 1, waitFor: "run-9" });
    expect(queue.get("chat-1")).toEqual({
      chatId: "chat-1",
      input: {
        content: "Then summarise it.\n\nAnd mail it to Sam.",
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
    queue.add(message("Then summarise it."));
    queue.restore(queue.take("chat-1")!, { attempts: 2, waitFor: "run-9" });
    queue.add(message("And mail it to Sam."));
    expect(queue.get("chat-1")).toMatchObject({ attempts: 2, waitFor: "run-9" });
  });

  it("survives a reload through its storage", () => {
    let saved: QueuedMessage[] = [];
    const storage = { load: () => saved, save: (messages: QueuedMessage[]) => void (saved = messages) };
    new MessageQueue(storage).add(message("Then summarise it."));
    expect(new MessageQueue(storage).get("chat-1")?.input.content).toBe("Then summarise it.");
  });
});
