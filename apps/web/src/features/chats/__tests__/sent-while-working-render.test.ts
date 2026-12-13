import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/api/types";
import { SentInRun, WaitingMessage } from "../sent-while-working";

/*
 * A person's messages sent while an agent worked, as they render (server-side, no browser): faded
 * and labeled at the bottom until the agent has them, with × for their sender only; then plain, in
 * place.
 */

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
    createElement(WaitingMessage, { message: message(), shared: false, canRemove: true, removing: false, onRemove: () => undefined, onOpen: () => undefined, ...props }),
  );

describe("messages sent while an agent works", () => {
  it("wait labeled, with × for their sender", () => {
    const html = waiting({});
    expect(html).toContain("Sent while working");
    expect(html).toContain("Use the Q4 numbers.");
    expect(html).toContain('data-slot="user-message"');
    expect(html).toContain('aria-label="Don&#x27;t send it"');
    const queued = waiting({ message: message({ delivery: { mode: "follow_up", state: "queued" } }), canRemove: false });
    expect(queued).toContain("Queued");
    expect(queued).not.toContain("send it");
  });

  it("name their sender in a shared chat", () => {
    const html = waiting({ shared: true, message: message({ author: { userId: "u-sam", agent: null, name: "Sam Taylor" } }), canRemove: false });
    expect(html).toContain("Sam Taylor");
    expect(html).not.toContain('data-slot="user-message"');
    expect(html).toContain("Sent while working");
  });

  it("show plain once the agent has them, from the event's words when the chat hasn't loaded the message", () => {
    const html = renderToStaticMarkup(
      createElement(SentInRun, { block: { text: "Then a summary.", author: { userId: "u-alex", name: "Alex Morgan" } }, message: null, shared: false, onOpen: () => undefined }),
    );
    expect(html).toContain("Then a summary.");
    expect(html).toContain('data-slot="user-message"');
    expect(html).not.toContain("Queued");
  });
});
