import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/api/types";
import { SentInRun, WaitingMessage } from "../sent-while-working";
import { SharedChatContext } from "../shared-chat";

/*
 * A person's messages sent while an agent worked, as they render (server-side, no browser): lighter
 * and labeled at the bottom until the agent has them, with Take back for their sender only; then
 * plain, in place.
 */

const ALEX = "u-alex";

function message(partial: Partial<Message> = {}): Message {
  return {
    id: "q1",
    chatId: "chat-1",
    role: "user",
    content: "Use the Q4 numbers.",
    attachments: [],
    author: { userId: "u-alex", agent: null, name: "Alex Morgan" },
    runId: "r1",
    createdAt: "2026-12-09T09:00:00.000Z",
    delivery: { mode: "steer", state: "queued" },
    ...partial,
  };
}

const waiting = (props: Partial<Parameters<typeof WaitingMessage>[0]>) =>
  renderToStaticMarkup(
    createElement(WaitingMessage, { message: message(), mine: true, canRemove: true, removing: false, onRemove: () => undefined, onOpen: () => undefined, ...props }),
  );

const inRun = (props: Partial<Parameters<typeof SentInRun>[0]>, shared = false) =>
  renderToStaticMarkup(
    createElement(
      SharedChatContext,
      { value: { shared, viewerId: ALEX, creator: null } },
      createElement(SentInRun, { block: { text: "Then a summary.", author: { userId: ALEX, name: "Alex Morgan" } }, message: null, viewerId: ALEX, onOpen: () => undefined, ...props }),
    ),
  );

describe("messages sent while an agent works", () => {
  it("wait labeled, and their sender may take them back", () => {
    const html = waiting({});
    expect(html).toContain("Sent while working");
    expect(html).toContain("Use the Q4 numbers.");
    expect(html).toContain('data-slot="user-message"');
    expect(html).toContain(">Take back<");
    const queued = waiting({ message: message({ delivery: { mode: "follow_up", state: "queued" } }), canRemove: false });
    expect(queued).toContain("Queued");
    expect(queued).not.toContain("Take back");
    expect(waiting({ message: message({ runId: null, delivery: { mode: "follow_up", state: "queued" } }) })).toContain("Starts the next run");
  });

  it("name whoever else sent them, without a bubble", () => {
    const html = waiting({ mine: false, message: message({ author: { userId: "u-sam", agent: null, name: "Sam Taylor" } }), canRemove: false });
    expect(html).toContain("Sam Taylor");
    expect(html).not.toContain('data-slot="user-message"');
    expect(html).toContain("Sent while working");
  });

  it("show plain once the agent has them, from the event's words when the chat hasn't loaded the message", () => {
    const html = inRun({});
    expect(html).toContain("Then a summary.");
    expect(html).toContain('data-slot="user-message"');
    expect(html).not.toContain("Queued");
  });

  it("are the reader's own only when the reader wrote them", () => {
    const sam = { userId: "u-sam", name: "Sam Taylor" };
    expect(inRun({ block: { text: "And mine", author: sam } }, true)).not.toContain('data-slot="user-message"');
    expect(inRun({ block: { text: "And mine", author: sam } }, true)).toContain("Sam Taylor");
    // An older server doesn't say who: the reader in a chat of their own, somebody in a shared one.
    expect(inRun({ block: { text: "And mine", author: null } })).toContain('data-slot="user-message"');
    expect(inRun({ block: { text: "And mine", author: null } }, true)).not.toContain('data-slot="user-message"');
  });
});
