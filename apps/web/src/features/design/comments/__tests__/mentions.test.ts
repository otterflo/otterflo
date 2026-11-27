import { describe, expect, it } from "vitest";
import { encodeMentions, mentionCandidates, mentionsIn, mentionToken, parseBody, plainBody, type MentionCandidate } from "../mentions";

describe("parseBody", () => {
  it("splits text and mentions", () => {
    expect(parseBody("Hey <@agent:claude-code>, ask <@user:u_123> first.")).toEqual([
      { type: "text", text: "Hey " },
      { type: "mention", kind: "agent", id: "claude-code" },
      { type: "text", text: ", ask " },
      { type: "mention", kind: "user", id: "u_123" },
      { type: "text", text: " first." },
    ]);
  });

  it("keeps a body without mentions as one text", () => {
    expect(parseBody("Drop the mark lower.")).toEqual([{ type: "text", text: "Drop the mark lower." }]);
    expect(parseBody("")).toEqual([]);
  });

  it("leaves things that only look like mentions as text", () => {
    expect(parseBody("<@team:x> and <@user:>")).toEqual([{ type: "text", text: "<@team:x> and <@user:>" }]);
  });
});

describe("mentionsIn", () => {
  it("lists each mention once, in order", () => {
    expect(mentionsIn("<@user:a> <@agent:otterflo> <@user:a>")).toEqual([
      { kind: "user", id: "a" },
      { kind: "agent", id: "otterflo" },
    ]);
  });
});

describe("encodeMentions", () => {
  const picked = [
    { kind: "user" as const, id: "u1", name: "Sam" },
    { kind: "user" as const, id: "u2", name: "Sam Taylor" },
    { kind: "agent" as const, id: "claude-code", name: "Claude Code" },
  ];

  it("turns picked names into tokens, longer names first", () => {
    expect(encodeMentions("@Claude Code move it. Thanks @Sam Taylor!", picked)).toBe(`${mentionToken({ kind: "agent", id: "claude-code" })} move it. Thanks <@user:u2>!`);
    expect(encodeMentions("cc @Sam", picked)).toBe("cc <@user:u1>");
  });

  it("only takes a name that ends where a word ends", () => {
    expect(encodeMentions("@Samantha can you look", picked)).toBe("@Samantha can you look");
  });

  it("leaves text without picked mentions alone", () => {
    expect(encodeMentions("email me @ noon", [])).toBe("email me @ noon");
  });

  it("escapes names with special characters", () => {
    expect(encodeMentions("@Dana (QA) ok", [{ kind: "user", id: "d", name: "Dana (QA)" }])).toBe("<@user:d> ok");
  });
});

describe("plainBody", () => {
  it("writes mentions as @names", () => {
    const names: Record<string, string> = { "agent:claude-code": "Claude Code" };
    expect(plainBody("<@agent:claude-code> fix it, <@user:zz>", (ref) => names[`${ref.kind}:${ref.id}`])).toBe("@Claude Code fix it, @someone");
  });
});

describe("mentionCandidates", () => {
  const candidates: MentionCandidate[] = [
    { kind: "user", id: "u1", name: "Alex Morgan" },
    { kind: "user", id: "u2", name: "Sam Taylor" },
    { kind: "agent", id: "claude-code", name: "Claude Code" },
    { kind: "agent", id: "otterflo", name: "Otterflo" },
  ];

  it("puts agents first when nothing is typed", () => {
    expect(mentionCandidates("", candidates).map((item) => item.id)).toEqual(["claude-code", "otterflo", "u1", "u2"]);
  });

  it("matches the start of a name, then any word, then anywhere", () => {
    expect(mentionCandidates("o", candidates).map((item) => item.id)).toEqual(["otterflo", "claude-code", "u1", "u2"]);
    expect(mentionCandidates("mor", candidates).map((item) => item.id)).toEqual(["u1"]);
    expect(mentionCandidates("zz", candidates)).toEqual([]);
  });

  it("keeps to the limit", () => {
    expect(mentionCandidates("", candidates, 2)).toHaveLength(2);
  });
});
