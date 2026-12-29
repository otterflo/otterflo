import { describe, expect, it } from "vitest";
import type { Machine } from "../types";
import { accountLine, activityLine, endedLine, expiryWarning, goneLine, maySignIn, stateWord } from "../words";

const NOW = new Date("2026-11-28T12:00:00Z");
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();
const ACCOUNT = { method: "claude.ai", email: "alex@acme.example", plan: "Max", loginExpiresAt: days(20) };
const machine = (overrides: Partial<Machine> = {}): Machine => ({
  id: "m1",
  workspaceId: "w",
  person: { userId: "u", name: "Alex Morgan" },
  state: "paused",
  signIn: "signed_in",
  account: ACCOUNT,
  claudeCodeVersion: "2.1.330",
  runs: [],
  lastUsedAt: NOW.toISOString(),
  expiresAt: days(30),
  createdAt: days(-3),
  off: null,
  endedAt: null,
  endReason: null,
  ...overrides,
});

describe("a cloud machine's card", () => {
  it("names its state, and says when that waits for the person", () => {
    expect(stateWord(machine({ state: "creating", signIn: "signed_out" }))).toEqual({ text: "Setting up", tone: "busy" });
    expect(stateWord(machine({ state: "ready" }))).toEqual({ text: "Ready", tone: "ok" });
    expect(stateWord(machine({ state: "ready", signIn: "signed_out" }))).toEqual({ text: "Not signed in", tone: "wait" });
    expect(stateWord(machine({ state: "ready", signIn: "signing_in" }))).toEqual({ text: "Signing in", tone: "busy" });
    expect(stateWord(machine({ state: "paused" }))).toEqual({ text: "Paused", tone: "ok" });
    expect(stateWord(machine({ state: "paused", signIn: "signed_out" }))).toEqual({ text: "Paused", tone: "wait" });
    expect(stateWord(machine({ state: "resuming" }))).toEqual({ text: "Waking up", tone: "busy" });
    expect(stateWord(machine({ off: { reason: "workspace", since: days(-1), deletesAt: days(6), message: "Off." } }))).toEqual({ text: "Off", tone: "off" });
  });

  it("says which Claude account it's signed in to, never more", () => {
    expect(accountLine(machine())).toBe("Signed in to Claude · Max · alex@acme.example");
    expect(accountLine(machine({ account: { ...ACCOUNT, plan: null } }))).toBe("Signed in to Claude · alex@acme.example");
    expect(accountLine(machine({ signIn: "signed_out", account: null }))).toBe("Not signed in to Claude");
  });

  it("warns from 3 days before Claude's sign-in ends, and offers to sign in again then", () => {
    expect(expiryWarning(machine(), NOW)).toBeNull();
    expect(maySignIn(machine(), NOW)).toBe(false);
    const soon = machine({ account: { ...ACCOUNT, loginExpiresAt: "2026-11-30T15:00:00Z" } });
    expect(expiryWarning(soon, NOW, "UTC")).toBe("Your Claude sign-in ends on November 30. Sign in again before then.");
    expect(maySignIn(soon, NOW)).toBe(true);
    expect(expiryWarning(machine({ account: { ...ACCOUNT, loginExpiresAt: days(-1) } }), NOW)).toBe("Your Claude sign-in in your cloud machine ended. Sign in again.");
    expect(maySignIn(machine({ signIn: "signed_out", account: null }), NOW)).toBe(true);
    expect(maySignIn(machine({ state: "creating", signIn: "signed_out", account: null }), NOW)).toBe(false);
    expect(maySignIn(machine({ signIn: "signed_out", off: { reason: "server", since: days(-1), deletesAt: days(6), message: "Off." } }), NOW)).toBe(false);
  });

  it("says what it's doing and why one went", () => {
    expect(activityLine(machine({ runs: ["r1", "r2"] }))).toBe("2 runs are going on it.");
    expect(activityLine(machine())).toMatch(/^It sleeps between runs/);
    expect(goneLine(machine({ state: "gone", endReason: "expired" }))).toBe("Your cloud machine was removed after 30 days without use. Set it up again and sign in to Claude.");
  });
});

describe("the sign-in's end", () => {
  it("reads as signed in, or why not", () => {
    expect(endedLine({ reason: "exited", signIn: "signed_in", message: null })).toMatchObject({ title: "Signed in to Claude", ok: true });
    expect(endedLine({ reason: "exited", signIn: "signed_out", message: null })).toMatchObject({ title: "You're not signed in", ok: false });
    expect(endedLine({ reason: "expired", signIn: "signed_out", message: null }).title).toBe("The sign-in closed after 10 minutes");
    expect(endedLine({ reason: "exited", signIn: "signed_out", message: "Your cloud machine was lost." })).toEqual({ title: "The sign-in didn't start", detail: "Your cloud machine was lost.", ok: false });
    expect(endedLine({ reason: "closed", signIn: "signed_out", message: "Otterflo restarted during your sign-in, so it stopped. Start again." })).toEqual({
      title: "The sign-in stopped",
      detail: "Otterflo restarted during your sign-in, so it stopped. Start again.",
      ok: false,
    });
  });
});
