import { describe, expect, it } from "vitest";
import { atTime } from "@/lib/time";
import { accountPatch, kindsOf, withRules } from "../abilities";
import { accountEntries, changeLabel, kindMark, rulesKey, toolMark, undoRules } from "../rule-changes";
import type { Account, Rule, RuleChangeLine } from "../types";
import { LATELY, ME, SLACK_ACCOUNT } from "./fixtures";

const RILEY = { userId: "u-riley", name: "Riley Moore" };
const ALEX = { userId: ME.id, name: ME.name };
const NOW = new Date("2026-12-27T15:00:00Z");
const EARLIER = "2026-12-27T14:40:00Z";
const reader = { viewerId: ME.id, now: NOW };

const line = (over: Partial<RuleChangeLine> = {}): RuleChangeLine => ({ ability: "post", api: null, label: "Post and reply", from: "ask", to: "allowed", by: RILEY, agent: false, policy: false, at: EARLIER, ...over });
/** The account with rules saved on it, as its page has it then. */
const having = (rules: Record<string, Rule>, apiRules: Record<string, Rule> = {}): Account => withRules(SLACK_ACCOUNT, { rules, apiRules });
const kind = (account: Account, id: string) => kindsOf(account).find((each) => each.id === id)!;
const tool = (account: Account, api: string) => kindsOf(account).flatMap((each) => each.tools).find((each) => each.api === api)!;

describe("the bar beside a rule that changed", () => {
  it("says who and when, and what the rule was", () => {
    const always = having({ post: "allowed" });
    expect(kindMark(kind(always, "post"), [line()], reader)).toEqual({ label: `Changed by Riley Moore ${atTime(EARLIER, NOW)}`, was: "ask" });
    expect(kindMark(kind(always, "read"), [line()], reader)).toBeNull();
  });

  it("says when an agent did it, for whom, and that they said yes where it may do more now", () => {
    const when = atTime(EARLIER, NOW);
    expect(changeLabel(line({ agent: true }), ME.id, NOW)).toBe(`Changed by an agent for Riley Moore ${when}. Riley said yes.`);
    expect(changeLabel(line({ agent: true, by: ALEX }), ME.id, NOW)).toBe(`Changed by an agent for you ${when}. You said yes.`);
    // Nobody is asked for a rule that lets agents do less.
    expect(changeLabel(line({ agent: true, from: "allowed", to: "ask" }), ME.id, NOW)).toBe(`Changed by an agent for Riley Moore ${when}`);
    expect(changeLabel(line({ policy: true }), ME.id, NOW)).toBe(`Changed by Riley Moore for the whole workspace ${when}`);
    expect(changeLabel(line({ by: null }), ME.id, NOW)).toBe(`Changed by someone ${when}`);
  });

  it("leaves out what the reader did by hand, and what is a day old", () => {
    const always = kind(having({ post: "allowed" }), "post");
    expect(kindMark(always, [line({ by: ALEX })], reader)).toBeNull();
    expect(kindMark(always, [line({ by: ALEX, agent: true })], reader)?.was).toBe("ask");
    expect(kindMark(always, [line({ at: "2026-12-26T14:59:00Z" })], reader)).toBeNull();
    // Picked in the History both show, whoever did it and however long ago.
    expect(kindMark(always, [line({ by: ALEX, at: "2026-12-01T09:00:00Z" })], { ...reader, picked: "2026-12-01T09:00:00Z" })?.was).toBe("ask");
  });

  it("doesn't say what it was once it is another rule again, except for the change that is picked", () => {
    const blocked = kind(having({ post: "off" }), "post");
    expect(kindMark(blocked, [line()], reader)).toBeNull();
    expect(kindMark(blocked, [line()], { ...reader, picked: EARLIER })).toMatchObject({ note: "Ask first → Always allow" });
  });

  it("names the one tool that changed on its kind's row, and marks that tool alone", () => {
    const account = having({}, { "slack.post": "off" });
    const lines = [line({ api: "slack.post", label: "Post a message", to: "off" })];
    expect(kindMark(kind(account, "post"), lines, reader)).toEqual({ label: `Post a message: Changed by Riley Moore ${atTime(EARLIER, NOW)}` });
    expect(toolMark(tool(account, "slack.post"), lines, reader)?.was).toBe("ask");
    expect(toolMark(tool(account, "slack.reply"), lines, reader)).toBeNull();
  });

  it("marks a tool that follows its kind with its kind's change", () => {
    const account = having({ post: "allowed" }, { "slack.reply": "off" });
    expect(toolMark(tool(account, "slack.post"), [line()], reader)?.was).toBe("ask");
    // It has a rule of its own, which didn't change.
    expect(toolMark(tool(account, "slack.reply"), [line()], reader)).toBeNull();
  });
});

describe("an account's History", () => {
  it("has what agents did and the changes of its rules between them, a save each", () => {
    const together = [line({ at: "2026-11-28T11:50:00Z" }), line({ at: "2026-11-28T11:50:00Z", ability: "read", label: "Read", from: "allowed", to: "ask" })];
    const entries = accountEntries({ lines: [line({ agent: true, by: ALEX }), ...together], uses: LATELY, older: false }, ME.id);
    expect(entries.map((entry) => [entry.title, entry.rules.length, entry.use?.id ?? null])).toEqual([
      ["Post and reply", 1, null],
      ["Sent a reply to riley@globex.example", 0, "call:x1"],
      ["2 rules changed", 2, null],
      ["Read 14 new emails", 0, "call:x2"],
    ]);
    expect(entries[0]!.key).toBe(rulesKey(EARLIER));
    expect(entries.map((entry) => entry.by.text)).toEqual(["An agent, for you", "Claude Code, for Sam · SUP-41", "Riley Moore", "Sort the support inbox"]);
  });

  it("keeps a change back that is older than what is here of the rest, until that is read", () => {
    const old = line({ at: "2026-11-01T08:00:00Z" });
    expect(accountEntries({ lines: [old], uses: LATELY, older: true }, ME.id).some((entry) => entry.rules.length)).toBe(false);
    expect(accountEntries({ lines: [old], uses: LATELY, older: false }, ME.id).at(-1)?.rules).toEqual([old]);
  });

  it("doesn't count the rules of a save that may be only partly here", () => {
    const lines = [...Array.from({ length: 18 }, (_, n) => line({ at: `2026-12-26T10:${String(59 - n).padStart(2, "0")}:00Z` })), line({ at: "2026-12-26T09:00:00Z" }), line({ at: "2026-12-26T09:00:00Z", ability: "read", label: "Read" })];
    expect(accountEntries({ lines, uses: [], older: false }, ME.id).at(-1)?.title).toBe("Rules changed");
  });
});

describe("Undo just this", () => {
  it("puts a kind and a tool back as they were", () => {
    const account = having({ post: "allowed" }, { "slack.reply": "off" });
    const back = undoRules([line({ api: "slack.reply", label: "Reply in a thread", from: "ask", to: "off" }), line()], account);
    // The kind's first: it takes its tools along.
    expect(back).toEqual([
      { id: "post", rule: "ask" },
      { id: "post", rule: "ask", api: "slack.reply" },
    ]);
    const patch = accountPatch(back!, account);
    expect(patch).toEqual({ rules: { post: null }, apiRules: { "slack.reply": "ask" } });
    expect(kindsOf(withRules(account, patch)).map((each) => [each.id, each.rule, each.differ])).toEqual(kindsOf(SLACK_ACCOUNT).map((each) => [each.id, each.rule, each.differ]));
  });

  it("keeps the rule a tool had of its own before its kind got the same one", () => {
    const blocked = line({ api: "slack.post", label: "Post a message", from: "ask", to: "off", at: "2026-12-26T09:00:00Z" });
    const whole = line({ from: "ask", to: "off" });
    const account = { ...having({ post: "off" }), ruleChanges: [whole, blocked] };
    const back = undoRules([whole], account);
    expect(back).toEqual([
      { id: "post", rule: "ask" },
      { id: "post", rule: "off", api: "slack.post" },
    ]);
    const after = withRules(account, accountPatch(back!, account));
    expect([kind(after, "post").rule, tool(after, "slack.post")]).toMatchObject(["ask", { rule: "off", own: true }]);
    // It followed its kind again in between: then it goes along.
    const between = [line({ from: "ask", to: "off", at: "2026-12-26T10:00:00Z" }), line({ from: "off", to: "ask", at: "2026-12-26T11:00:00Z" })];
    expect(undoRules([whole], { ...account, ruleChanges: [whole, ...between, blocked] })).toEqual([{ id: "post", rule: "ask" }]);
  });

  it("isn't offered where it would undo something else, or can't be", () => {
    // Somebody changed it once more since.
    expect(undoRules([line()], having({ post: "off" }))).toBeNull();
    // For the whole workspace: that is done on the workspace's policy.
    expect(undoRules([line({ policy: true })], having({ post: "allowed" }))).toBeNull();
    // The workspace holds it now.
    const held = { ...having({ post: "allowed" }), abilities: SLACK_ACCOUNT.abilities.map((ability) => (ability.id === "post" ? { ...ability, rule: "allowed" as const, own: true, policy: { kind: "lock" as const, rule: "allowed" as const } } : ability)) };
    expect(undoRules([line()], held)).toBeNull();
    expect(undoRules([line({ ability: "gone" })], SLACK_ACCOUNT)).toBeNull();
  });
});

describe("a rule that is being saved", () => {
  it("shows at once as the API will answer it", () => {
    const always = withRules(SLACK_ACCOUNT, accountPatch([{ id: "draft", rule: "allowed" }], SLACK_ACCOUNT));
    expect(always.abilities.find((ability) => ability.id === "draft")).toMatchObject({ rule: "allowed", own: true });
    expect(kind(always, "draft").rule).toBe("allowed");
    // Back to what it is with none set.
    const again = withRules(always, accountPatch([{ id: "draft", rule: "needs_approval" }], always));
    expect(again.abilities.find((ability) => ability.id === "draft")).toMatchObject({ rule: "allowed", own: false });
    expect(kind(again, "draft").rule).toBe("needs_approval");
  });

  it("drops a tool's rule that is its kind's, as the API does", () => {
    const one = withRules(SLACK_ACCOUNT, { apiRules: { "slack.post": "off" } });
    expect(tool(one, "slack.post")).toMatchObject({ rule: "off", own: true });
    expect(kind(one, "post").differ).toBe(1);
    expect(tool(withRules(one, { rules: { post: "off" } }), "slack.post")).toMatchObject({ rule: "off", own: false });
    expect(tool(withRules(one, { apiRules: { "slack.post": null } }), "slack.post")).toMatchObject({ rule: "ask", own: false });
  });
});
