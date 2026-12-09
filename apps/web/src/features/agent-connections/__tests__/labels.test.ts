import { describe, expect, it } from "vitest";
import { aboveCap, cleanDevice, connectedLabel, connectionName, setUpLine, sourceLine } from "../labels";

const client = { name: "Cursor", kind: "registered" as const, host: null, redirectHost: "localhost:47312", madeByAppOn: null };

describe("where a client comes from", () => {
  it("vouches for a client the Otterflo app made, and says where it returns", () => {
    expect(sourceLine({ ...client, name: "Claude Code", kind: "app", madeByAppOn: "Alex’s Mac" })).toEqual({
      text: "Set up by the Otterflo app on Alex’s Mac",
      trusted: true,
      returnsTo: "localhost:47312",
    });
  });

  it("gives an agent's own claim and its metadata document's host", () => {
    expect(sourceLine({ ...client, name: "Claude", kind: "metadata", host: "claude.ai", redirectHost: "claude.ai" })).toEqual({
      text: "It calls itself Claude · from claude.ai",
      trusted: false,
      returnsTo: null,
    });
    expect(sourceLine({ ...client, kind: "metadata", host: "cursor.com" })).toEqual({
      text: "It calls itself Cursor · from cursor.com",
      trusted: false,
      returnsTo: "localhost:47312",
    });
  });

  it("says a loopback client signs in on this computer, naming its callback", () => {
    expect(sourceLine(client)).toEqual({ text: "It calls itself Cursor · signing in on this computer (localhost:47312)", trusted: false, returnsTo: null });
    expect(sourceLine({ ...client, redirectHost: "127.0.0.1:52914", host: "127.0.0.1:52914" }).text).toBe(
      "It calls itself Cursor · signing in on this computer (127.0.0.1:52914)",
    );
  });

  it("names a registered client's callback that leaves this computer", () => {
    expect(sourceLine({ ...client, redirectHost: "vscode.dev", host: "vscode.dev" })).toEqual({
      text: "It calls itself Cursor · from vscode.dev",
      trusted: false,
      returnsTo: null,
    });
  });

  it("never trusts a client that only claims to be the app's", () => {
    expect(sourceLine({ ...client, kind: "app", madeByAppOn: null }).trusted).toBe(false);
  });
});

describe("the device name", () => {
  it("keeps 1 to 64 characters, trimmed", () => {
    expect(cleanDevice("  Alex’s Mac ")).toBe("Alex’s Mac");
    expect(cleanDevice("a".repeat(64))).toBe("a".repeat(64));
    expect(cleanDevice("💻".repeat(64))).toBe("💻".repeat(64));
  });

  it("refuses an empty, long or control-character name", () => {
    expect(cleanDevice("   ")).toBeNull();
    expect(cleanDevice("a".repeat(65))).toBeNull();
    expect(cleanDevice("Alex\nMac")).toBeNull();
    expect(cleanDevice("Alex‮caM")).toBeNull();
    expect(cleanDevice("Alex Mac")).toBeNull();
  });
});

describe("Settings' words", () => {
  it("names a connection by its agent and device", () => {
    expect(connectionName("Claude Code", "Alex’s Mac")).toBe("Claude Code on Alex’s Mac");
    expect(connectionName("Cursor", null)).toBe("Cursor");
  });

  it("says how it was set up", () => {
    expect(setUpLine("app", null)).toBe("By the Otterflo app");
    expect(setUpLine("metadata", "claude.ai")).toBe("Signed in from claude.ai");
    expect(setUpLine("registered", "127.0.0.1:47400")).toBe("Signed in by the agent itself");
    expect(setUpLine("registered", null)).toBe("Signed in by the agent itself");
  });

  it("says when it was connected", () => {
    const now = new Date(2026, 10, 28, 15);
    expect(connectedLabel(new Date(2026, 10, 28, 9).toISOString(), now)).toBe("Connected today");
    expect(connectedLabel(new Date(2026, 10, 27, 9).toISOString(), now)).toBe("Connected yesterday");
    expect(connectedLabel(new Date(2026, 10, 3, 9).toISOString(), now)).toBe("Connected on Nov 3");
  });

  it("caps a mode at the workspace's highest", () => {
    expect(aboveCap("full_access", "accept_edits")).toBe(true);
    expect(aboveCap("accept_edits", "accept_edits")).toBe(false);
    expect(aboveCap("ask_before_changes", "ask_before_changes")).toBe(false);
    expect(aboveCap("full_access", null)).toBe(false);
    // Auto sits between Accept edits and Full access.
    expect(aboveCap("auto", "accept_edits")).toBe(true);
    expect(aboveCap("auto", "auto")).toBe(false);
    expect(aboveCap("full_access", "auto")).toBe(true);
  });
});
