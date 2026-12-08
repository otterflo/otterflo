import { afterEach, describe, expect, it } from "vitest";
import { resetNewChatText, sendInNewChat, startNewChatWith, takeNewChatSend, takeNewChatText } from "@/features/chats/new-chat-text";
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
