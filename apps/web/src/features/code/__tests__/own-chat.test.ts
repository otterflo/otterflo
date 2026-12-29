import { describe, expect, it } from "vitest";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { chatToTell, takesPlace } from "../own-chat";

/* Which chat is beside a change, and who hears what somebody points at in it. */

const OWN = "chat-own";
const OTHER = "chat-other";
const ask = (over: Partial<Parameters<typeof chatToTell>[0]>) => chatToTell({ chat: null, own: null, writing: false, readOnly: false, ...over });

describe("what is asked about a change", () => {
  it("goes to the agent that made it, whichever chat is on screen", () => {
    expect(ask({ own: OWN })).toBe(OWN);
    expect(ask({ own: OWN, chat: OWN })).toBe(OWN);
    expect(ask({ own: OWN, chat: NEW_CHAT })).toBe(OWN);
    expect(ask({ own: OWN, chat: OTHER })).toBe(OWN);
  });

  it("stays in the box somebody writes in", () => {
    expect(ask({ own: OWN, chat: OTHER, writing: true })).toBe(OTHER);
    expect(ask({ own: OWN, chat: NEW_CHAT, writing: true })).toBe(NEW_CHAT);
  });

  it("goes to the chat on screen, else to a new one, for a change without a chat of theirs", () => {
    expect(ask({ chat: OTHER })).toBe(OTHER);
    expect(ask({})).toBe(NEW_CHAT);
    // A chat they only read has no box.
    expect(ask({ chat: OTHER, readOnly: true })).toBe(NEW_CHAT);
  });
});

describe("a change's own chat", () => {
  const takes = (over: Partial<Parameters<typeof takesPlace>[0]>) => takesPlace({ chat: OTHER, own: OWN, cameByItself: false, cameAlong: true, writing: false, ...over });

  it("takes the place of a chat that came by itself, and of a new one that was there already", () => {
    expect(takes({ cameByItself: true })).toBe(true);
    expect(takes({ chat: NEW_CHAT })).toBe(true);
  });

  it("leaves a chat that somebody opened, wrote in or closed as it is", () => {
    expect(takes({})).toBe(false);
    expect(takes({ chat: NEW_CHAT, cameAlong: false })).toBe(false);
    expect(takes({ chat: NEW_CHAT, writing: true })).toBe(false);
    expect(takes({ cameByItself: true, writing: true })).toBe(false);
    expect(takes({ chat: null })).toBe(false);
  });

  it("waits for a click when others are in it, or there is none", () => {
    expect(takes({ own: null, cameByItself: true })).toBe(false);
    expect(takes({ chat: OWN, cameByItself: true })).toBe(false);
  });
});
