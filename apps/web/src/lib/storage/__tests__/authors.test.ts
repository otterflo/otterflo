import { describe, expect, it } from "vitest";
import { authorDevice, authorLabel, firstName, isAgentAuthor } from "../authors";

const claude = { id: "claude-code", name: "Claude Code" };

describe("author labels", () => {
  it("names the person, or the agent and the person it worked for", () => {
    expect(authorLabel({ name: "Priya Shah", agent: null })).toBe("Priya Shah");
    expect(authorLabel({ name: "Priya Shah", agent: claude })).toBe("Claude Code for Priya");
    expect(authorLabel({ name: "Priya Shah", agent: claude, device: null })).toBe("Claude Code for Priya");
  });

  it("names the device for the desktop app's changes", () => {
    expect(authorLabel({ name: "Priya Shah", agent: claude, device: "Priya's Mac" })).toBe("Claude Code on Priya's Mac");
    expect(authorLabel({ name: "Priya Shah", agent: null, device: "Priya's Mac" })).toBe("Priya Shah on Priya's Mac");
  });

  it("ignores a blank device", () => {
    expect(authorLabel({ name: "Priya Shah", agent: claude, device: "   " })).toBe("Claude Code for Priya");
    expect(authorDevice({ device: "  Studio Mac  " })).toBe("Studio Mac");
    expect(authorDevice({})).toBeNull();
  });

  it("keeps the helpers it always had", () => {
    expect(firstName("  Sam Lee ")).toBe("Sam");
    expect(isAgentAuthor({ agent: claude })).toBe(true);
    expect(isAgentAuthor({ agent: null })).toBe(false);
  });
});
