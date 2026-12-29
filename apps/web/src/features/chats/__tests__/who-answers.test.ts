import { describe, expect, it } from "vitest";
import type { ChatMember, ChatMembers } from "../api";
import { emptyRunState, type RunState } from "../run-state";
import type { Approval } from "../run-types";
import { agentAnswers, agentNamed, othersWrite, takesUnanswered, waitsForWords } from "../who-answers";
import { ALEX, SAM } from "./open-chat-fixtures";

/*
 * Who a message is for in a chat other people write in too (../who-answers.ts).
 */

const DANA = { userId: "u-dana", name: "Dana Brooks" };
const person = (who: { userId: string; name: string }) => ({ ...who, image: null });
const member = (who: { userId: string; name: string }, access: ChatMember["access"]): ChatMember => ({ ...person(who), access, addedBy: null, addedAt: "2026-11-22T09:00:00.000Z" });
const members = (creator: { userId: string; name: string }, ...rest: ChatMember[]): ChatMembers => ({ creator: person(creator), members: rest });

describe("whether others write in a chat", () => {
  it("no: a chat of one's own, a new one, and one others may only read", () => {
    expect(othersWrite(undefined, undefined, ALEX.userId)).toBe(false);
    expect(othersWrite({ access: "owner", memberCount: 0 }, undefined, ALEX.userId)).toBe(false);
    expect(othersWrite({ access: "owner", memberCount: 1 }, members(ALEX, member(SAM, "view")), ALEX.userId)).toBe(false);
    // A server that can't share chats.
    expect(othersWrite({ access: "owner", memberCount: 0 }, null, ALEX.userId)).toBe(false);
  });

  it("yes: someone who was given the chat to write in, and whoever made it", () => {
    expect(othersWrite({ access: "owner", memberCount: 2 }, members(ALEX, member(SAM, "view"), member(DANA, "reply")), ALEX.userId)).toBe(true);
    expect(othersWrite({ access: "reply", memberCount: 1 }, undefined, ALEX.userId)).toBe(true);
    expect(othersWrite({ access: "reply", memberCount: 1 }, members(SAM, member(ALEX, "reply")), ALEX.userId)).toBe(true);
  });

  it("isn't known while a shared chat's people load", () => {
    expect(othersWrite({ access: "owner", memberCount: 1 }, undefined, ALEX.userId)).toBeNull();
  });
});

describe("the agent a text names", () => {
  const AGENTS = [{ id: "otterflo", name: "Otterflo" }, { id: "kiro", name: "Kiro" }, { id: "codex", name: "Codex" }];
  const named = (text: string, ...names: string[]) => agentNamed(text, AGENTS, members(ALEX, ...names.map((name, at) => member({ userId: `u-${at}`, name }, "reply"))));

  it("is the first one, whoever else is named", () => {
    expect(named("@Alex Morgan, @Codex and @Otterflo know")).toBe("codex");
    expect(named("Thanks all")).toBeNull();
    expect(agentNamed("@otterflo?", AGENTS, undefined)).toBe("otterflo");
  });

  it("isn't one when its name only begins a person's, and is when both have the same", () => {
    expect(named("@Kiro Tanaka, lunch?", "Kiro Tanaka")).toBeNull();
    expect(named("@Kiro Tanaka, lunch? @Kiro has a table", "Kiro Tanaka")).toBe("kiro");
    expect(named("@Kiro, lunch?", "Kiro")).toBe("kiro");
  });
});

describe("whether an agent answers", () => {
  const people = { others: true, named: false, about: null, waits: false };

  it("always where nobody else writes", () => {
    expect(agentAnswers({ ...people, others: false })).toBe(true);
  });

  it("with other people, when it is named, about a card, and while it waits for these words", () => {
    expect(agentAnswers(people)).toBe(false);
    expect(agentAnswers({ ...people, about: "node" })).toBe(false);
    expect(agentAnswers({ ...people, named: true })).toBe(true);
    expect(agentAnswers({ ...people, about: "approval" })).toBe(true);
    expect(agentAnswers({ ...people, waits: true })).toBe(true);
  });

  it("only a server that lists the field takes a message nobody answers", () => {
    expect(takesUnanswered(["about", "answer"])).toBe(true);
    expect(takesUnanswered(["about"])).toBe(false);
    expect(takesUnanswered(undefined)).toBe(false);
  });
});

describe("a question or a plan that waits", () => {
  const waiting = (change: Partial<Approval>): RunState => {
    const approval = { id: "ap-1", tool: "run_command", status: "pending", requestedFor: { userId: ALEX.userId, name: ALEX.name }, input: {}, ...change } as Approval;
    return { ...emptyRunState("run-1"), blocks: [{ kind: "approval", approvalId: "ap-1" } as RunState["blocks"][number]], approvals: { "ap-1": approval } };
  };

  it("is answered by the words of the person it asks", () => {
    expect(waitsForWords(waiting({ tool: "otterflo:ask_person" }), ALEX.userId)).toBe(true);
    expect(waitsForWords(waiting({ tool: "present_plan", plan: { markdown: "1. Look" } as never }), ALEX.userId)).toBe(true);
  });

  it("isn't by anyone else's, once it is answered, or for a card that only takes Allow or Deny", () => {
    expect(waitsForWords(waiting({ tool: "ask_person" }), SAM.userId)).toBe(false);
    expect(waitsForWords(waiting({ tool: "ask_person", status: "allowed" as never }), ALEX.userId)).toBe(false);
    expect(waitsForWords(waiting({}), ALEX.userId)).toBe(false);
    expect(waitsForWords(emptyRunState("run-1"), ALEX.userId)).toBe(false);
  });
});
