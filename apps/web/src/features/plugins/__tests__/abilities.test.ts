import { describe, expect, it } from "vitest";
import type { ToolRules, ToolRuleValue } from "@/features/settings/api";
import {
  accountPatch,
  DATABASE_READ_TOOLS,
  GITHUB_CHANGE_TOOLS,
  type GroupItem,
  groupOf,
  groupRule,
  groupTakes,
  kindsOf,
  sectionChanges,
  sectionRule,
  setAll,
  toolItems,
  toolsByEffect,
} from "../abilities";
import type { Ability, Account, AccountApi, Rule, ToolPolicy } from "../types";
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

  it("offers a group what any of its items takes: money never moves on its own", () => {
    expect(groupTakes(groupOf("changes", [item("change", "ask"), item("spend", "ask", ["ask", "off"])]))).toEqual(ALL);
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

/** A mailbox as the server answers today: a rule for each kind of action, and whether someone set it. */
function mailbox({ rules = {}, tools = {}, held = {} }: { rules?: Partial<Record<"read" | "draft" | "send" | "spend", Rule>>; tools?: Record<string, Rule>; held?: Record<string, ToolPolicy> } = {}) {
  const four: Rule[] = ["allowed", "needs_approval", "ask", "off"];
  const ability = (id: "read" | "draft" | "send" | "spend", label: string, unset: Rule): Ability => {
    const apis = APIS.filter((api) => api.ability === id);
    const policies = apis.map((api) => held[api.api]);
    return {
      id,
      label,
      effect: id === "read" ? "read" : "write",
      rule: rules[id] ?? unset,
      default: unset,
      own: rules[id] !== undefined,
      takes: id === "spend" ? ["ask", "off"] : four,
      apis: apis.length,
      policy: policies.every((policy) => policy?.kind === policies[0]?.kind && policy?.rule === policies[0]?.rule) ? (policies[0] ?? null) : null,
    };
  };
  const abilities = [ability("read", "Read", "allowed"), ability("draft", "Write drafts", "allowed"), ability("send", "Send", "ask"), ability("spend", "Change budgets", "ask")];
  const apis = APIS.map((api): AccountApi => ({ ...api, rule: tools[api.api] ?? abilities.find((each) => each.id === api.ability)!.rule, own: tools[api.api] !== undefined, policy: held[api.api] ?? null }));
  return { abilities, apis } satisfies Pick<Account, "abilities" | "apis">;
}

const APIS = [
  { api: "mail.search", title: "Search mail", ability: "read", writes: "never" as const },
  { api: "mail.draft", title: "Save a draft", ability: "draft", writes: "always" as const },
  { api: "mail.reply_draft", title: "Save a reply", ability: "draft", writes: "always" as const },
  { api: "mail.send", title: "Send an email", ability: "send", writes: "always" as const },
  { api: "ads.budget", title: "Set a budget", ability: "spend", writes: "always" as const },
];

const rowsOf = (account: Pick<Account, "abilities" | "apis">) => Object.fromEntries(kindsOf(account).map((kind) => [kind.id, [kind.rule, kind.differ]]));

describe("what an account's rows say is what happens", () => {
  it("drafts nobody set a rule for run in Auto and ask elsewhere, and say so, each tool too", () => {
    const account = mailbox();
    expect(rowsOf(account)).toEqual({ read: ["allowed", 0], draft: ["needs_approval", 0], send: ["ask", 0], spend: ["ask", 0] });
    expect(kindsOf(account)[1]!.tools.map((tool) => tool.rule)).toEqual(["needs_approval", "needs_approval"]);
    // Once someone says "Always allow", they run in every mode, and the row says that.
    expect(rowsOf(mailbox({ rules: { draft: "allowed" } })).draft).toEqual(["allowed", 0]);
    expect(rowsOf(mailbox({ rules: { draft: "ask" } })).draft).toEqual(["ask", 0]);
  });

  it("saves Always allow on drafts as such, and Allow in Auto as no rule at all", () => {
    expect(accountPatch([{ id: "draft", rule: "allowed" }], mailbox())).toEqual({ rules: { draft: "allowed" } });
    expect(accountPatch([{ id: "draft", rule: "needs_approval" }], mailbox({ rules: { draft: "allowed" } }))).toEqual({ rules: { draft: null } });
    expect(accountPatch([{ id: "read", rule: "allowed" }], mailbox({ rules: { read: "ask" } }))).toEqual({ rules: { read: null } });
    expect(accountPatch([{ id: "send", rule: "ask" }], mailbox({ rules: { send: "allowed" } }))).toEqual({ rules: { send: null } });
  });

  it("lets one tool of the drafts run always: the API would drop that while the drafts have no rule of their own", () => {
    expect(accountPatch([{ id: "draft", rule: "allowed", api: "mail.draft" }], mailbox())).toEqual({ rules: { draft: "needs_approval" }, apiRules: { "mail.draft": "allowed" } });
    expect(accountPatch([{ id: "draft", rule: "allowed", api: "mail.draft" }], mailbox({ rules: { draft: "ask" } }))).toEqual({ apiRules: { "mail.draft": "allowed" } });
    // The same when both are saved at once, as undoing a change does.
    const always = mailbox({ rules: { draft: "allowed" } });
    expect(accountPatch([{ id: "draft", rule: "needs_approval" }, { id: "draft", rule: "allowed", api: "mail.draft" }], always)).toEqual({ rules: { draft: "needs_approval" }, apiRules: { "mail.draft": "allowed" } });
    // Back to what the drafts do: it follows them again.
    expect(accountPatch([{ id: "draft", rule: "needs_approval", api: "mail.draft" }], mailbox({ tools: { "mail.draft": "off" } }))).toEqual({ apiRules: { "mail.draft": null } });
  });

  it("counts the tools that end up with another rule, by one of their own or by the workspace's", () => {
    expect(rowsOf(mailbox({ tools: { "mail.draft": "off" } })).draft).toEqual(["needs_approval", 1]);
    expect(rowsOf(mailbox({ held: { "mail.draft": { kind: "floor", rule: "ask" } } })).draft).toEqual(["needs_approval", 1]);
    // A floor that is looser than the rule holds nothing back.
    expect(rowsOf(mailbox({ rules: { draft: "ask" }, held: { "mail.draft": { kind: "floor", rule: "needs_approval" } } })).draft).toEqual(["ask", 0]);
    // Held together, the whole row is.
    const lock: ToolPolicy = { kind: "lock", rule: "off" };
    const [, drafts] = kindsOf(mailbox({ held: { "mail.draft": lock, "mail.reply_draft": lock } }));
    expect(drafts).toMatchObject({ held: lock, differ: 0 });
  });

  it("says what all the tools do when each has the same rule of its own", () => {
    // Its one tool is blocked, so nothing of it happens, whatever is set for the kind.
    expect(rowsOf(mailbox({ tools: { "mail.send": "off" } })).send).toEqual(["off", 0]);
    expect(rowsOf(mailbox({ tools: { "mail.draft": "ask", "mail.reply_draft": "ask" } })).draft).toEqual(["ask", 0]);
  });

  it("without its tools, while they can't be read, still has its rows", () => {
    expect(rowsOf({ abilities: mailbox().abilities, apis: [] })).toEqual({ read: ["allowed", 0], draft: ["needs_approval", 0], send: ["ask", 0], spend: ["ask", 0] });
    expect(toolsByEffect({ abilities: mailbox().abilities })).toEqual([]);
  });

  it("splits the tools into what reads and what changes", () => {
    expect(toolsByEffect(mailbox()).map((part) => [part.title, part.tools.map((tool) => tool.api)])).toEqual([
      ["Reads", ["mail.search"]],
      ["Changes", ["mail.draft", "mail.reply_draft", "mail.send", "ads.budget"]],
    ]);
  });

  it("sets them all at once: whoever has its own follows again, and money keeps asking", () => {
    const account = mailbox({ rules: { send: "allowed" }, tools: { "mail.draft": "off" } });
    const changes = toolsByEffect(account)[1]!.tools;
    expect(setAll(account, changes, "allowed")).toEqual([{ id: "draft", rule: "allowed" }]);
    expect(accountPatch(setAll(account, changes, "allowed"), account)).toEqual({ rules: { draft: "allowed" }, apiRules: { "mail.draft": null } });
    expect(setAll(account, changes, "off").map((change) => change.id)).toEqual(["draft", "send", "spend"]);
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
