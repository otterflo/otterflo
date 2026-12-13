import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { resetNewChatText, sendInNewChat, startNewChatWith, takeNewChatSend, takeNewChatText } from "@/features/chats/new-chat-text";
import { AskBox } from "../ask-box";
import { validateAskSearch } from "../ask";
import { askAttachments } from "../use-ask";

describe("?ask=1", () => {
  it("focuses the ask box; anything else doesn't", () => {
    expect(validateAskSearch({ ask: 1 })).toEqual({ ask: true });
    expect(validateAskSearch({ ask: "1" })).toEqual({ ask: true });
    expect(validateAskSearch({ ask: true })).toEqual({ ask: true });
    expect(validateAskSearch({ ask: "0" })).toEqual({});
    expect(validateAskSearch({})).toEqual({});
  });
});

describe("the ask box's message", () => {
  afterEach(() => resetNewChatText());

  it("attaches the teamspace's folder first, then the files, once each", () => {
    expect(askAttachments("r-sales", [{ id: "f1" }, { id: "r-sales" }])).toEqual(["r-sales", "f1"]);
    expect(askAttachments(null, [{ id: "f1" }])).toEqual(["f1"]);
    expect(askAttachments(null, [])).toEqual([]);
  });

  it("is taken once, only by the chat made for it, apart from words to finish", () => {
    sendInNewChat({ chatId: "chat-1", text: "Summarize the week", attachments: ["r-sales"] });
    startNewChatWith("Use Gmail to ");
    expect(takeNewChatSend(null)).toBeNull();
    expect(takeNewChatSend("chat-2")).toBeNull();
    expect(takeNewChatSend("chat-1")).toEqual({ chatId: "chat-1", text: "Summarize the week", attachments: ["r-sales"] });
    expect(takeNewChatSend("chat-1")).toBeNull();
    expect(takeNewChatText()).toBe("Use Gmail to ");
  });
});

describe("Home ask box", () => {
  const scope = { id: "sales", label: "Sales" };
  const props = { value: "Compare", placeholder: "Ask", scope, onChange: () => {}, onSubmit: () => {} };

  it("shows the correct marks and remove actions for attached files", () => {
    const files = [{ id: "a", name: "Orders.csv" }, { id: "b", name: "Plan.md" }];
    const html = renderToStaticMarkup(createElement(AskBox, { ...props, files, onRemoveFile: () => {} }));
    expect(html).toContain('data-kind="csv"');
    expect(html).toContain('data-kind="md"');
    expect(html).toContain('aria-label="Remove Orders.csv"');
    expect(html).toContain('aria-label="Remove Plan.md"');
  });

  it("offers the scope menu on Home and keeps the team folder scope fixed on its own page", () => {
    const pickable = renderToStaticMarkup(createElement(AskBox, { ...props, scopes: [scope], onScope: () => {} }));
    const fixed = renderToStaticMarkup(createElement(AskBox, props));
    expect(pickable).toContain('aria-label="Ask in Sales"');
    expect(fixed).not.toContain('aria-label="Ask in Sales"');
    expect(fixed).toContain(">Sales<");
  });
});
