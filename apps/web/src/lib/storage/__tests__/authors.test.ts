import { describe, expect, it } from "vitest";
import { authorDevice, authorInWords, authorLabel, firstName, isAgentAuthor } from "../authors";

const claude = { id: "claude-code", name: "Claude Code" };

describe("author labels", () => {
  it("names the person, or the agent and the person it worked for", () => {
    expect(authorLabel({ name: "Alex Morgan", agent: null })).toBe("Alex Morgan");
    expect(authorLabel({ name: "Alex Morgan", agent: claude })).toBe("Claude Code for Alex");
    expect(authorLabel({ name: "Alex Morgan", agent: claude, device: null })).toBe("Claude Code for Alex");
  });

  it("names the device for the desktop app's changes", () => {
    expect(authorLabel({ name: "Alex Morgan", agent: claude, device: "Alex's Mac" })).toBe("Claude Code on Alex's Mac");
    expect(authorLabel({ name: "Alex Morgan", agent: null, device: "Alex's Mac" })).toBe("Alex Morgan on Alex's Mac");
  });

  it("says who inside a sentence, for the person reading it", () => {
    const alex = { userId: "u-alex", name: "Alex Morgan" };
    expect(authorInWords({ ...alex, agent: null }, "u-alex")).toBe("you");
    expect(authorInWords({ ...alex, agent: null }, "u-sam")).toBe("Alex Morgan");
    expect(authorInWords({ ...alex, agent: claude }, "u-alex")).toBe("Claude Code");
    expect(authorInWords({ ...alex, agent: claude }, "u-sam")).toBe("Claude Code for Alex");
    // What Otterflo did by itself has no person to work for.
    expect(authorInWords({ userId: "otterflo", name: "Otterflo", agent: { id: "otterflo", name: "Otterflo" } }, "u-sam")).toBe("Otterflo");
  });

  it("ignores a blank device", () => {
    expect(authorLabel({ name: "Alex Morgan", agent: claude, device: "   " })).toBe("Claude Code for Alex");
    expect(authorDevice({ device: "  Studio Mac  " })).toBe("Studio Mac");
    expect(authorDevice({})).toBeNull();
  });

  it("keeps the helpers it always had", () => {
    expect(firstName("  Sam Taylor ")).toBe("Sam");
    expect(isAgentAuthor({ agent: claude })).toBe(true);
    expect(isAgentAuthor({ agent: null })).toBe(false);
  });
});
