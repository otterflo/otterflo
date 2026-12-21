import { describe, expect, it } from "vitest";
import { allowedLine, appLine, canPick, effectiveRule, groupChoice, groupLine, policyNote, rulesSummary, sharedPolicy, startRule, toolsPatch } from "../policy";

const FOUR = ["allowed", "needs_approval", "ask", "off"] as const;

describe("a rule under the workspace policy", () => {
  it("is a lock's, or the stricter of the account's and a floor's", () => {
    expect(effectiveRule("allowed", { kind: "lock", rule: "off" })).toBe("off");
    expect(effectiveRule("allowed", { kind: "floor", rule: "ask" })).toBe("ask");
    expect(effectiveRule("off", { kind: "floor", rule: "ask" })).toBe("off");
    expect(effectiveRule("needs_approval", null)).toBe("needs_approval");
  });

  it("leaves an account nothing on a lock, and nothing looser than a floor", () => {
    expect(FOUR.filter((rule) => canPick(rule, { kind: "lock", rule: "off" }))).toEqual([]);
    expect(FOUR.filter((rule) => canPick(rule, { kind: "floor", rule: "ask" }))).toEqual(["ask", "off"]);
    expect(FOUR.filter((rule) => canPick(rule, null))).toEqual([...FOUR]);
  });

  it("says why beside the rule", () => {
    expect(policyNote({ kind: "lock", rule: "off" })).toBe("Locked · your workspace");
    expect(policyNote({ kind: "floor", rule: "ask" })).toBe("At least Asks first · your workspace");
  });
});

describe("the panel's choices (P18)", () => {
  const tools = { a: { kind: "lock" as const, rule: "off" as const }, b: { kind: "lock" as const, rule: "off" as const } };

  it("gives a group the choice its tools share, else Per tool", () => {
    expect(groupChoice(["a", "b"], tools)).toEqual({ choice: "lock", rule: "off" });
    expect(groupChoice(["a", "c"], tools)).toEqual({ choice: "per_tool", rule: null });
    expect(groupChoice(["c", "d"], tools)).toEqual({ choice: "teams", rule: null });
    expect(sharedPolicy([tools.a, null])).toBeNull();
  });

  it("sends each tool the rule picked, or one it takes; Teams decide clears them", () => {
    const items = [
      { api: "a", takes: FOUR },
      { api: "spend", takes: ["ask", "off"] as const },
    ];
    expect(toolsPatch(items, "floor", "needs_approval")).toEqual({ a: { kind: "floor", rule: "needs_approval" }, spend: { kind: "floor", rule: "ask" } });
    expect(toolsPatch(items, "lock", null)).toEqual({ a: { kind: "lock", rule: "ask" }, spend: { kind: "lock", rule: "ask" } });
    expect(toolsPatch(items, "teams", "off")).toEqual({ a: null, spend: null });
    expect(startRule(["off"])).toBe("off");
  });

  it("words the group and the allowed row", () => {
    expect(groupLine(6, 0)).toBe("6 tools · each account decides");
    expect(groupLine(5, 2)).toBe("5 tools · 2 set by the workspace");
    expect(groupLine(1, 1)).toBe("1 tool · set by the workspace");
    expect(allowedLine({ mode: "approved", allowed: true, accounts: 2, app: "HubSpot", workspace: "Acme Studio" })).toBe(
      "Acme Studio allows only approved plugins. Turned off, its 2 accounts pause and nobody can connect it.",
    );
    expect(allowedLine({ mode: "any", allowed: false, accounts: 1, app: "Notion", workspace: "Acme Studio" })).toBe(
      "Acme Studio allows any plugin unless it’s turned off here. Its account is paused and nobody can connect Notion until it’s allowed.",
    );
  });
});

describe("the policy page's rows (P19)", () => {
  it("sums up tool rules", () => {
    expect(rulesSummary({ locked: 1, floors: 1 })).toBe("1 locked · 1 at least");
    expect(rulesSummary({ locked: 2, floors: 0 })).toBe("2 locked");
    expect(rulesSummary({ locked: 0, floors: 0 })).toBe("Teams decide");
  });

  it("says an app's accounts and teams, or that they are paused", () => {
    expect(appLine({ kind: "app", accounts: 2, teams: ["General", "Studio"], allowed: true })).toBe("2 accounts · General, Studio");
    expect(appLine({ kind: "app", accounts: 0, teams: [], allowed: true })).toBe("No accounts yet");
    expect(appLine({ kind: "app", accounts: 1, teams: ["Studio"], allowed: false })).toBe("1 account paused · comes back if you allow it again");
    expect(appLine({ kind: "custom", accounts: 3, teams: [], allowed: true })).toBe("3 connections");
  });
});
