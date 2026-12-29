import { afterEach, describe, expect, it } from "vitest";
import { hearNewChatText, newChatTextWaits, resetNewChatText, startNewChatWith, takeNewChatText } from "../new-chat-text";

/*
 * Words another screen leaves for a new chat (./new-chat-text.ts), with more than one message box on
 * screen: Home's, or a small one at a thing on a page, beside the chat panel's.
 */

afterEach(() => resetNewChatText());

/** A box as it comes to the chat `chatId`, with what it was given so far, and how it goes. */
function box(chatId: string | null, inPanel: boolean) {
  const heard: string[] = [];
  return { heard, leave: hearNewChatText({ chatId, inPanel }, (text) => heard.push(text)) };
}

describe("words for a new chat, for the person to finish", () => {
  it("land in the chat panel's field, once, also when another box comes first", () => {
    startNewChatWith("Use Gmail to ");
    const home = box(null, false);
    expect(home.heard).toEqual([]);
    const panel = box(null, true);
    expect(panel.heard).toEqual(["Use Gmail to "]);
    // Strict mode runs the effect again, and the panel comes back to a new chat later.
    panel.leave();
    expect(box(null, true).heard).toEqual([]);
    expect(home.heard).toEqual([]);
  });

  it("wait for a new chat: a chat with words of its own leaves them", () => {
    startNewChatWith("Use Gmail to ");
    expect(box("chat-1", true).heard).toEqual([]);
    expect(newChatTextWaits()).toBe(true);
    expect(box(null, true).heard).toEqual(["Use Gmail to "]);
    expect(newChatTextWaits()).toBe(false);
  });

  it("come to a new chat that is on screen already, each time some are left", () => {
    const panel = box(null, true);
    startNewChatWith("Use Gmail to ");
    startNewChatWith("Use the Orders database to ");
    expect(panel.heard).toEqual(["Use Gmail to ", "Use the Orders database to "]);
    // It went to a chat: what comes now waits for the next new one.
    panel.leave();
    startNewChatWith("Use Slack to ");
    expect(panel.heard).toHaveLength(2);
    expect(takeNewChatText()).toBe("Use Slack to ");
  });

  it("are the last ones left", () => {
    startNewChatWith("Use Gmail to ");
    startNewChatWith("Use the Orders database to ");
    expect(box(null, true).heard).toEqual(["Use the Orders database to "]);
  });
});
