import { describe, expect, it } from "vitest";
import type { ToolRules, ToolRuleValue } from "@/features/settings/api";
import {
  accountGroups,
  accountPatch,
  DATABASE_READ_TOOLS,
  GITHUB_CHANGE_TOOLS,
  type GroupItem,
  groupOf,
  groupRule,
  groupRuleChanges,
  groupTakes,
  sectionChanges,
  sectionRule,
  toolItems,
} from "../abilities";
import type { Rule } from "../types";
import { HELLO_ACCOUNT } from "./fixtures";

const ALL: ToolRuleValue[] = ["allowed", "ask", "off"];
const item = (id: string, rule: Rule, takes: Rule[] = ALL, defaultRule: Rule = "ask"): GroupItem => ({ id, label: id, rule, default: defaultRule, takes, covers: [] });

describe("a plugin's abilities in groups (contracts/plugins.md, \"A plugin's page\")", () => {
  it("gives a group the rule most of its items have, a tie going to the stricter one", () => {
    expect(groupRule([item("a", "ask"), item("b", "ask"), item("c", "allowed")])).toBe("ask");
    expect(groupRule([item("a", "allowed"), item("b", "ask")])).toBe("ask");
    expect(groupRule([item("a", "allowed"), item("b", "off")])).toBe("off");
    expect(groupRule([item("a", "allowed")])).toBe("allowed");
    expect(groupRule([])).toBeNull();
  });

  it("splits an account into Reads and Changes, each ability listing the APIs it covers, and names the exceptions", () => {
    const { reads, changes } = accountGroups(HELLO_ACCOUNT);
    expect(reads.items.map((one) => one.id)).toEqual(["read"]);
    expect(reads.items[0]!.covers).toEqual(["Search mail", "Read an email"]);
    expect(reads.rule).toBe("allowed");
    expect(reads.exceptions).toEqual([]);
    expect(changes.items.map((one) => one.id)).toEqual(["draft", "send", "organize", "delete"]);
    expect(changes.items.find((one) => one.id === "send")!.covers).toEqual(["Send an email", "Reply"]);
    // Two ask, one runs, one is off: the group asks, and the other two are its exceptions.
    expect(changes.rule).toBe("ask");
    expect(changes.exceptions.map((one) => [one.id, one.rule])).toEqual([
      ["draft", "allowed"],
      ["delete", "off"],
    ]);
  });

  it("changes a group's rule on the items that had it, leaving exceptions as they are (Q3)", () => {
    const { changes } = accountGroups(HELLO_ACCOUNT);
    expect(groupRuleChanges(changes, "allowed")).toEqual([
      { id: "send", rule: "allowed" },
      { id: "organize", rule: "allowed" },
    ]);
    expect(groupRuleChanges(changes, "ask")).toEqual([]);
  });

  it("leaves an item that can't take the new rule as an exception: money never moves on its own", () => {
    const group = groupOf("changes", [item("change", "ask"), item("spend", "ask", ["ask", "off"])]);
    expect(groupRuleChanges(group, "allowed")).toEqual([{ id: "change", rule: "allowed" }]);
    expect(groupRuleChanges(group, "off")).toEqual([
      { id: "change", rule: "off" },
      { id: "spend", rule: "off" },
    ]);
    expect(groupTakes(group)).toEqual(ALL);
    expect(groupTakes(groupOf("changes", [item("spend", "ask", ["ask", "off"])]))).toEqual(["ask", "off"]);
  });

  it("sends a rule back at its ability's default as null, as PATCH { rules } takes it", () => {
    expect(accountPatch([{ id: "send", rule: "allowed" }, { id: "organize", rule: "ask" }, { id: "nope", rule: "off" }], HELLO_ACCOUNT)).toEqual({ rules: { send: "allowed", organize: null } });
  });

  it("sends a tool's rule as it is, and an ability's change puts its tools with rules of their own back to it", () => {
    const account = {
      abilities: HELLO_ACCOUNT.abilities,
      apis: [
        { api: "imap.send", title: "Send an email", ability: "send", writes: "always" as const, rule: "off" as const, own: true },
        { api: "imap.reply", title: "Reply", ability: "send", writes: "always" as const, rule: "ask" as const, own: false },
      ],
    };
    expect(accountPatch([{ id: "send", rule: "needs_approval", api: "imap.reply" }], account)).toEqual({ apiRules: { "imap.reply": "needs_approval" } });
    expect(accountPatch([{ id: "send", rule: "allowed" }], account)).toEqual({ rules: { send: "allowed" }, apiRules: { "imap.send": null } });
  });

  it("reads GitHub's and a database's groups from the workspace's tool rules", () => {
    const rules: Pick<ToolRules, "tools" | "workspace"> = {
      tools: [
        { tool: "git_push", title: "Push to GitHub", source: "sandbox", readOnly: false, default: "allowed", takes: ALL },
        { tool: "open_pull_request", title: "Open a pull request", source: "otterflo", readOnly: false, default: "ask", takes: ALL },
        { tool: "comment_on_pull_request", title: "Comment on a pull request", source: "otterflo", readOnly: false, default: "ask", takes: ALL },
        { tool: "watch_pull_request", title: "Watch a pull request", source: "otterflo", readOnly: false, default: "allowed", takes: ALL },
        { tool: "list_sources", title: "List data sources", source: "otterflo", readOnly: true, default: "allowed", takes: ALL },
        { tool: "describe_source", title: "Describe a data source", source: "otterflo", readOnly: true, default: "allowed", takes: ALL },
        { tool: "query_source", title: "Query a data source", source: "otterflo", readOnly: true, default: "ask", takes: ALL },
      ],
      workspace: [{ tool: "open_pull_request", rule: "off", personal: false, updatedAt: "2026-12-01T00:00:00Z" }],
    };
    const changes = groupOf("changes", toolItems(GITHUB_CHANGE_TOOLS, rules));
    expect(changes.items.map((one) => [one.id, one.rule])).toEqual([
      ["git_push", "allowed"],
      ["open_pull_request", "off"],
      ["comment_on_pull_request", "ask"],
      ["watch_pull_request", "allowed"],
    ]);
    expect(changes.rule).toBe("allowed");
    // A database's reads: query_source asks by default, an exception to the reads that run.
    const reads = groupOf("reads", toolItems(DATABASE_READ_TOOLS, rules));
    expect(reads.rule).toBe("allowed");
    expect(reads.exceptions.map((one) => one.id)).toEqual(["query_source"]);
    expect(toolItems(GITHUB_CHANGE_TOOLS, undefined)).toEqual([]);
  });
});

describe("a section's toggle sets it all at once", () => {
  const four = ["allowed", "needs_approval", "ask", "off"] as const;
  const items = [
    { id: "send", rule: "ask" as const, takes: [...four] },
    { id: "delete", rule: "off" as const, takes: [...four] },
    { id: "spend", rule: "ask" as const, takes: ["ask", "off"] as Array<(typeof four)[number]> },
  ];

  it("shows a rule only when every item has it", () => {
    expect(sectionRule(items)).toBeNull();
    expect(sectionRule(items.filter((item) => item.rule === "ask"))).toBe("ask");
  });

  it("counts an item whose tools have rules of their own as not there yet", () => {
    const own = [{ id: "send", rule: "ask" as const, takes: [...four], apis: [{ api: "imap.send", title: "Send", rule: "off" as const, own: true }] }];
    expect(sectionChanges(own, "ask")).toEqual([{ id: "send", rule: "ask" }]);
  });

  it("gives every item that takes it the rule, exceptions included; spend keeps its own", () => {
    expect(sectionChanges(items, "needs_approval")).toEqual([
      { id: "send", rule: "needs_approval" },
      { id: "delete", rule: "needs_approval" },
    ]);
    expect(sectionChanges(items, "off")).toEqual([
      { id: "send", rule: "off" },
      { id: "spend", rule: "off" },
    ]);
  });
});
