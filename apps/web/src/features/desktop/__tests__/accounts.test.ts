import { describe, expect, it } from "vitest";
import { accountInitials, afterSignOut, menuGroups, rowForShortcut, staysSignedIn, switchPlan } from "../accounts";
import type { DesktopAccount, DesktopWorkspace } from "../bridge";
import { reloadForAccountChange } from "../switching";

const ws = (id: string, name = id): DesktopWorkspace => ({ id, name, slug: id, role: "owner", logo: null, color: null });
const account = (userId: string, email: string, active: boolean, workspaces: DesktopWorkspace[]): DesktopAccount => ({
  userId,
  name: "Priya Shah",
  email,
  image: null,
  active,
  needsSignIn: false,
  workspaces,
});

const fernway = account("u1", "priya@fernway.co", true, [ws("fernway", "Fernway Software"), ws("harbor"), ws("sandbox")]);
const kestrel = account("u2", "priya@kestrel.studio", false, [ws("kestrel", "Kestrel Studio"), ws("sandbox-k")]);

describe("the account menu with several accounts (D11)", () => {
  it("numbers ⌃1–⌃9 across accounts in menu order, and marks this window's workspace", () => {
    const groups = menuGroups([fernway, kestrel], "fernway");
    expect(groups.map((group) => group.rows.map((row) => row.shortcut))).toEqual([[0, 1, 2], [3, 4]]);
    expect(groups[0]!.rows[0]!.current).toBe(true);
    expect(groups.flatMap((group) => group.rows).filter((row) => row.current)).toHaveLength(1);
    expect(rowForShortcut(groups, 3)?.workspace.id).toBe("kestrel");
    expect(rowForShortcut(groups, 8)).toBeUndefined();
  });

  it("never marks another account's workspace as current, even with the same id", () => {
    const shared = account("u2", "priya@kestrel.studio", false, [ws("fernway")]);
    const groups = menuGroups([fernway, shared], "fernway");
    expect(groups[1]!.rows[0]!.current).toBe(false);
  });

  it("stops numbering after the ninth workspace", () => {
    const many = account("u1", "a@fernway.example", true, Array.from({ length: 11 }, (_, i) => ws(`w${i}`)));
    const rows = menuGroups([many], null).flatMap((group) => group.rows);
    expect(rows.map((row) => row.shortcut)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, null, null]);
  });
});

describe("switching accounts", () => {
  it("stays in the account for its own workspaces", () => {
    expect(switchPlan([fernway, kestrel], { account: fernway, workspace: fernway.workspaces[1]! })).toEqual({ switchTo: null, path: "/w/harbor" });
  });

  it("makes the other account active first, then opens its workspace", () => {
    expect(switchPlan([fernway, kestrel], { account: kestrel, workspace: kestrel.workspaces[0]! })).toEqual({ switchTo: "u2", path: "/w/kestrel" });
  });

  it("reloads a page only when another window switched to another account", () => {
    expect(reloadForAccountChange("u1", "u2", false)).toBe(true);
    expect(reloadForAccountChange("u1", "u2", true)).toBe(false);
    expect(reloadForAccountChange("u1", "u1", false)).toBe(false);
    expect(reloadForAccountChange("u1", null, false)).toBe(false);
  });
});

describe("signing out one account", () => {
  it("says who stays signed in", () => {
    expect(staysSignedIn([fernway, kestrel], "u1")).toBe("priya@kestrel.studio stays signed in");
    const third = account("u3", "p@harbor.example", false, []);
    expect(staysSignedIn([fernway, kestrel, third], "u1")).toBe("2 other accounts stay signed in");
    expect(staysSignedIn([fernway], "u1")).toBeNull();
  });

  it("goes to the next account's first workspace, or back to setup with none left", () => {
    expect(afterSignOut([fernway, kestrel], "u1")).toBe("/w/kestrel");
    expect(afterSignOut([fernway, account("u2", "x@y.example", false, [])], "u1")).toBe("/");
    expect(afterSignOut([fernway], "u1")).toBe("/desktop/setup");
  });

  it("initials come from the name, else the email", () => {
    expect(accountInitials({ name: "Priya Shah", email: "p@x" })).toBe("PS");
    expect(accountInitials({ name: "Priya", email: "p@x" })).toBe("PR");
    expect(accountInitials({ name: " ", email: "dana@fernway.example" })).toBe("D");
  });
});

describe("how a browser sign-in ends", () => {
  it("cancel is quiet, a replaced sign-in says nothing, a failure says why", async () => {
    const { signInOutcome } = await import("../sign-in");
    expect(signInOutcome({ account: fernway })).toEqual({ kind: "added", account: fernway });
    expect(signInOutcome({ account: null })).toEqual({ kind: "canceled" });
    expect(signInOutcome({ error: Object.assign(new Error("A newer sign-in started."), { code: "replaced" }) })).toEqual({ kind: "replaced" });
    expect(signInOutcome({ error: Object.assign(new Error("That link expired."), { code: "invalid_grant" }) })).toEqual({
      kind: "failed",
      message: "That link expired.",
    });
  });
});
