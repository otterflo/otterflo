import { describe, expect, it } from "vitest";
import { nameInBox } from "../ask-agent";
import { DraftStore } from "../drafts";
import { chatTimeline, unansweredBy, withNotes } from "../timeline";
import { agentNamed } from "../who-answers";
import { ALEX, message, SAM } from "./open-chat-fixtures";

/* "Ask Otterflo" at a message for the people in a chat: when it is there, and what it puts in the box. */

const sam = { userId: SAM.userId, agent: null, name: SAM.name };
const otterflo = { userId: null, agent: { id: "otterflo", name: "Otterflo" }, name: "Otterflo" };
const mine = message({ id: "m1", content: "Could they move up too?" });

describe("the reader's message that nobody answered", () => {
  const unanswered = (...messages: Parameters<typeof chatTimeline>[0]) => unansweredBy(chatTimeline(messages), ALEX.userId);

  it("is their newest one, when it is the last thing said", () => {
    expect(unanswered(mine)).toBe("m1");
    expect(unanswered(mine, message({ id: "m2", content: "And the prices?" }))).toBe("m2");
    // What Otterflo remembered isn't an answer.
    const noted = withNotes(chatTimeline([mine]), [{ key: "n1", at: "2026-11-22T10:00:00.000Z", runId: null }]);
    expect(unansweredBy(noted, ALEX.userId)).toBe("m1");
  });

  it("isn't one an agent took, or that somebody else has written after", () => {
    expect(unanswered({ ...mine, runId: "run-1" })).toBeNull();
    expect(unanswered(mine, message({ id: "m2", author: sam }))).toBeNull();
    expect(unanswered(mine, message({ id: "m2", role: "assistant", author: otterflo }))).toBeNull();
    expect(unanswered()).toBeNull();
  });

  it("is only their own, never what a routine wrote in their name", () => {
    expect(unanswered(message({ id: "m1", author: sam }))).toBeNull();
    expect(unanswered({ ...mine, author: { ...mine.author, agent: { id: "routine", name: "Weekly summary" } } })).toBeNull();
  });
});

describe("asking the agent", () => {
  const box = (text: string, name = "Otterflo") => {
    const drafts = new DraftStore();
    drafts.write("chat-1", text);
    nameInBox(drafts, "chat-1", name);
    return drafts.get("chat-1");
  };

  it("puts its name in the box, which has the keyboard then", () => {
    expect(box("")).toMatchObject({ text: "@Otterflo ", cue: true });
    // A name of two words is still one name there.
    const { text } = box("", "Claude Code");
    expect(agentNamed(`${text}could you?`, [{ id: "claude-code", name: "Claude Code" }], null)).toBe("claude-code");
  });

  it("goes before what is typed already, once", () => {
    expect(box("could you do it?").text).toBe("@Otterflo could you do it?");
    expect(box("  could you\ndo it?").text).toBe("@Otterflo could you\ndo it?");
    expect(box("Hey @otterflo, could you?")).toMatchObject({ text: "Hey @otterflo, could you?", cue: true });
  });
});
