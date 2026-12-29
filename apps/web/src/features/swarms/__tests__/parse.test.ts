import { describe, expect, it } from "vitest";
import { parseApproval } from "@/features/chats/run-types";
import { offersAlwaysAllow } from "@/features/chats/approval-text";
import { ASK_PERSON, ASK_TO_MERGE, IN_FLIGHT, LEAD_RUN, START_CARD, START_CARD_PRIVATE } from "../fixtures";
import {
  hasHelpersSettings,
  parseApprovalLead,
  parseHelper,
  parseHelperRows,
  parseHelpersSettings,
  parseInFlightRaw,
  parseLeadHelpers,
  readAskPerson,
  readAskToMerge,
  readStartCard,
  runSwarmFields,
} from "../parse";
import { HELPERS_DEFAULTS } from "../types";

describe("a helper, as the API sends it", () => {
  const wire = {
    helper: "DEV-13",
    task: { id: "DEV-13", title: "Pricing table component", path: "/Engineering/tasks/DEV-13 Pricing table component.md", team: "Engineering" },
    state: "working",
    run: { id: "run-13", status: "running", attempt: 1, startedAt: "2026-12-06T10:00:00Z", finishedAt: null },
    agent: { id: "opencode", name: "OpenCode" },
    model: { provider: "anthropic", id: "claude-sonnet" },
    mode: "accept_edits",
    where: { where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" } },
    scope: { write: ["/Engineering/web/src/pricing"], shared: [] },
    combine: "lead_branch",
    slice: { maxCostCents: 120, maxMinutes: 15 },
    spent: { costCents: 41, minutes: 6 },
    progress: { steps: 14, lastStep: "Edit PricingTable.tsx", lastEventAt: "2026-12-06T10:05:00Z" },
    waitingFor: null,
    review: null,
    somethingNew: true,
  };

  it("reads the contract's shape", () => {
    const helper = parseHelper(wire)!;
    expect(helper.helper).toBe("DEV-13");
    expect(helper.state).toBe("working");
    expect(helper.run?.id).toBe("run-13");
    expect(helper.slice).toEqual({ maxCostCents: 120, maxMinutes: 15 });
    expect(helper.progress).toEqual({ steps: 14, lastStep: "Edit PricingTable.tsx", lastEventAt: "2026-12-06T10:05:00Z" });
    expect(helper.where?.billing).toEqual({ model: "keys", compute: "otterflo" });
    expect(helper).not.toHaveProperty("somethingNew");
  });

  it("reads what it waits for and its review", () => {
    expect(parseHelper({ ...wire, state: "needs_person", waitingFor: { kind: "approval", tool: "git_push" } })!.waitingFor).toEqual({ kind: "approval", tool: "git_push" });
    expect(parseHelper({ ...wire, waitingFor: { kind: "place", name: "Alex's MacBook Pro" } })!.waitingFor).toEqual({ kind: "place", name: "Alex's MacBook Pro" });
    expect(parseHelper({ ...wire, waitingFor: { kind: "elsewhere" } })!.waitingFor).toBeNull();
    const review = parseHelper({ ...wire, state: "finished", review: { files: 3, kept: 1, rewound: 0, lines: { added: 142, removed: 8 }, pullRequest: { number: 482, state: "open", checks: "failing" } } })!.review;
    expect(review).toEqual({ files: 3, kept: 1, rewound: 0, lines: { added: 142, removed: 8 }, pullRequest: { number: 482, state: "open", checks: "failing", url: null } });
  });

  it("leaves out a helper without a handle or a known state", () => {
    expect(parseHelper({ ...wire, helper: undefined, task: undefined })).toBeNull();
    expect(parseHelper({ ...wire, state: "thinking" })).toBeNull();
    expect(parseHelper("DEV-13")).toBeNull();
    // The task's ID stands in for a missing handle.
    expect(parseHelper({ ...wire, helper: undefined })!.helper).toBe("DEV-13");
  });

  it("keeps rows hidden from the reader as their team only, each once", () => {
    const rows = parseHelperRows([wire, { hidden: true, team: "Sales" }, { hidden: true, team: "Sales", state: "working" }, wire, null, 4]);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual({ hidden: true, team: "Sales", key: "hidden-1", state: null });
    expect(rows[2]).toEqual({ hidden: true, team: "Sales", key: "hidden-2", state: "working" });
  });

  it("reads a lead's list, and anything else as no agents", () => {
    const listed = parseLeadHelpers({ swarm: { id: "swarm-1", left: { costCents: 360, minutes: 38 }, going: 2, pending: 0, total: 3, limits: { maxPerLead: 8, maxAtOnce: 4, maxDepth: 1 } }, helpers: [wire] });
    expect(listed.swarm).toEqual({ id: "swarm-1", left: { costCents: 360, minutes: 38 }, going: 2, pending: 0, total: 3, limits: { maxPerLead: 8, maxAtOnce: 4, maxDepth: 1 } });
    expect(listed.helpers).toHaveLength(1);
    expect(parseLeadHelpers(undefined)).toEqual({ swarm: null, helpers: [] });
    expect(parseLeadHelpers({ helpers: "none" })).toEqual({ swarm: null, helpers: [] });
  });
});

describe("a run's fields as a lead or a helper", () => {
  it("reads a lead's swarm", () => {
    const fields = runSwarmFields(LEAD_RUN);
    expect(fields.swarm?.id).toBe("swarm-1");
    expect(fields.swarm?.counts.needsPerson).toBe(1);
    expect(fields.swarm?.spentCents).toBe(140);
    expect(fields.helpersWait?.helpers).toEqual(["DEV-13", "DEV-14"]);
    expect(fields.helper).toBeNull();
  });

  it("reads who started a helper, never naming a chat lead's chat", () => {
    const fields = runSwarmFields({ parentRunId: "run-lead", rootRunId: "run-lead", depth: 1, swarmId: "swarm-1", helper: { swarmId: "swarm-1", lead: { runId: "run-lead", connectionId: null, agent: { id: "claude-code", name: "Claude Code" }, kind: "chat", taskId: null }, attempt: 2 } });
    expect(fields.depth).toBe(1);
    expect(fields.helper).toEqual({ swarmId: "swarm-1", lead: { runId: "run-lead", connectionId: null, agent: { id: "claude-code", name: "Claude Code" }, kind: "chat", taskId: null }, attempt: 2 });
  });

  it("reads a plain run, and an older server's, as neither", () => {
    expect(runSwarmFields({ id: "run-1", status: "running" })).toEqual({ parentRunId: null, rootRunId: null, depth: 0, swarmId: null, helper: null, swarm: null, helpersWait: null });
    expect(runSwarmFields(null).swarm).toBeNull();
  });
});

describe("the workspace's limits", () => {
  it("fills in the contract's defaults", () => {
    expect(parseHelpersSettings(undefined)).toEqual(HELPERS_DEFAULTS);
    expect(parseHelpersSettings({})).toEqual(HELPERS_DEFAULTS);
    expect(parseHelpersSettings({ enabled: false }).enabled).toBe(false);
    expect(parseHelpersSettings({ plans: "off" }).plans).toBe("off");
  });

  it("keeps each limit within the most a workspace may set, and routines within the workspace's", () => {
    const settings = parseHelpersSettings({ maxPerLead: 80, maxAtOnce: 0, maxDepth: 5, retries: -1, routines: { maxPerLead: 99, maxAtOnce: 99 } });
    expect(settings).toMatchObject({ maxPerLead: 50, maxAtOnce: 1, maxDepth: 2, retries: 0, routines: { maxPerLead: 50, maxAtOnce: 1 } });
  });

  it("knows a server without the setting", () => {
    expect(hasHelpersSettings({ maxRunMode: "accept_edits" })).toBe(false);
    expect(hasHelpersSettings({ helpers: { enabled: true } })).toBe(true);
  });
});

describe("cards", () => {
  it("keeps the lead of an agent's card, through the approvals parser", () => {
    const parsed = parseApproval({ id: "ap-1", runId: "run-13", tool: "git_push", title: "Push", status: "pending", requestedFor: { userId: "u-alex", name: "Alex Morgan" }, lead: { runId: "run-lead", agent: { id: "claude-code", name: "Claude Code" }, kind: "task", taskId: "DEV-12", chatId: null, title: "Rebuild the pricing page" } })!;
    expect(parsed.lead).toEqual({ runId: "run-lead", connectionId: null, agent: { id: "claude-code", name: "Claude Code" }, kind: "task", chatId: null, taskId: "DEV-12", title: "Rebuild the pricing page" });
    expect(parseApprovalLead(null)).toBeNull();
    expect(parseApprovalLead({ agent: { id: "x" } })).toBeNull();
  });

  it("reads a start card from the API's reading of the call", () => {
    const card = readStartCard(START_CARD)!;
    expect(card.rows.map((row) => row.title)).toEqual(["Pricing table component", "Plan comparison copy", "Check prices against Stripe"]);
    expect(card.rows[0]).toMatchObject({ agent: { id: "opencode", name: "OpenCode" }, team: "Engineering", slice: { maxCostCents: 120, maxMinutes: 15 }, where: { name: "Otterflo cloud" } });
    expect(card.estimate?.maxCostCents).toBe(300);
    expect(card.pool).toEqual({ maxCostCents: 500, maxMinutes: 60 });
    expect(card.privateContext).toBeNull();
    expect(card.plan).toBeNull();
  });

  it("reads a start card from the call alone, on a server that sends nothing beside it", () => {
    const card = readStartCard({ input: START_CARD.input })!;
    expect(card.rows.map((row) => row.title)).toHaveLength(3);
    expect(card.rows[0]!.agent).toEqual({ id: "opencode", name: "" });
    expect(card.rows[0]!.scope).toEqual({ write: ["/Engineering/web/src/pricing"], shared: [] });
    expect(card.estimate).toBeNull();
    expect(readStartCard({ input: { helpers: [] } })).toBeNull();
    expect(readStartCard({ input: { command: "ls" } })).toBeNull();
    // A retry names the agent's task.
    expect(readStartCard({ input: { helpers: [{ retry: "DEV-13", instructions: "Again." }] } })!.rows[0]).toMatchObject({ title: "DEV-13", retry: "DEV-13" });
  });

  it("reads the plan the API checked before anything starts, with its words", () => {
    const planned = {
      title: "Pricing table component",
      retry: null,
      agent: { id: "opencode", name: "OpenCode" },
      model: null,
      mode: "accept_edits",
      team: "Engineering",
      scope: { write: ["/Engineering/web/src/pricing"], shared: [] },
      slice: { maxCostCents: 120, maxMinutes: 15 },
      where: { where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" } },
      combine: "lead_branch",
    };
    const estimate = { helpers: 1, maxCostCents: 120, maxMinutes: 15, sandboxMinutes: 15, places: [{ where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" }, helpers: 1 }], plan: null, includedMinutesLeft: 540 };
    const card = readStartCard({ input: { helpers: [{ title: "Pricing table component", instructions: "Build it." }] }, start: { helpers: [planned], estimate, words: "Start 1 agent? Up to $1.20 and 15 minutes of Otterflo cloud time." } })!;
    expect(card.rows[0]).toMatchObject({ title: "Pricing table component", retry: null, agent: { id: "opencode", name: "OpenCode" }, slice: { maxCostCents: 120, maxMinutes: 15 } });
    expect(card.estimate?.maxMinutes).toBe(15);
    expect(card.words).toBe("Up to $1.20 and 15 minutes of Otterflo cloud time.");
  });

  it("offers no Always allow on a start that carries the plan or private-context line", () => {
    expect(readStartCard(START_CARD_PRIVATE)!.privateContext).toEqual({ used: ["/Finance", "sam@acme.example"], team: "Sales", text: null });
    expect(readStartCard(START_CARD_PRIVATE)!.plan).toEqual({ name: "Claude plan", sessionsAtOnce: 3 });
    expect(offersAlwaysAllow(START_CARD_PRIVATE)).toBe(false);
    expect(offersAlwaysAllow(START_CARD)).toBe(true);
    expect(offersAlwaysAllow({ tool: "use_secret" })).toBe(false);
    expect(offersAlwaysAllow({ tool: "write_file" })).toBe(true);
    // A message to an agent asks every time when it carries the private-context or plan line (`start`); otherwise it follows its rule.
    const privateContext = { used: ["/Finance"], team: "Sales", text: "This chat used /Finance, which some of Sales can't open." };
    expect(offersAlwaysAllow({ tool: "message_helper", input: { helper: "SAL-3", text: "Q4 is up." }, start: { privateContext } })).toBe(false);
    expect(offersAlwaysAllow({ tool: "otterflo:message_helper", start: {} })).toBe(false);
    expect(offersAlwaysAllow({ tool: "message_helper", input: { helper: "SAL-3", text: "Keep it short." }, start: null })).toBe(true);
  });

  it("reads ask_person: one to five options, images in the workspace only", () => {
    const ask = readAskPerson(ASK_PERSON.input)!;
    expect(ask).toEqual({
      id: "headline",
      title: "Which headline goes on the pricing page?",
      summary: "Both fit the hero. The first tested better with the sales team.",
      options: [
        { label: "Simple pricing for every team", primary: true },
        { label: "Pay for what your team uses", primary: false },
      ],
      other: true,
      images: [{ path: "/Marketing/Spring launch/hero-a.png", alt: "Headline A on the hero" }],
      about: null,
    });
    const many = readAskPerson({ title: "Pick", options: ["a", "b", "c", "d", "e", "f"], images: [{ path: "https://acme.example/x.png" }] })!;
    expect(many.options.map((option) => option.label)).toEqual(["a", "b", "c", "d", "e"]);
    expect(many.images).toEqual([]);
    expect(readAskPerson({ title: "Nothing to pick" })).toBeNull();
    expect(readAskPerson({ title: "Say it", other: true })!.options).toEqual([]);
    expect(readAskPerson({ options: [{ label: "a" }] })).toBeNull();
  });

  it("reads ask_to_merge, with what the API read of the pull request", () => {
    const merge = readAskToMerge(ASK_TO_MERGE)!;
    expect(merge).toMatchObject({ repo: "acme/web", number: 482, headSha: "9f2c1ab", pullRequest: { title: "Annual plan toggle", state: "open", checks: "passing", files: 6, lines: { added: 214, removed: 31 }, blocked: null } });
    // Its branches, who opened it and whether it comes from a fork: what the person merges into what.
    expect(merge.pullRequest).toMatchObject({ headBranch: "otterflo/DEV-12-annual-plan-toggle", baseBranch: "main", author: "otterflo[bot]", fromFork: false });
    const older = readAskToMerge({ input: { repo: "acme/web", number: 7 }, pullRequest: { title: "Old card", state: "open" } })!;
    expect(older.pullRequest).toMatchObject({ headBranch: null, baseBranch: null, author: null, fromFork: false });
    expect(readAskToMerge({ input: { repo: "acme/web", number: 8 }, pullRequest: { title: "A fork's", fromFork: true } })!.pullRequest!.fromFork).toBe(true);
    expect(readAskToMerge({ input: { repo: "acme/web", number: 5 } })!.pullRequest).toBeNull();
    expect(readAskToMerge({ input: { repo: "acme/web" } })).toBeNull();
  });
});

describe("In flight", () => {
  it("reads its four lists", () => {
    const raw = parseInFlightRaw(IN_FLIGHT);
    expect(raw.cards).toHaveLength(3);
    expect(raw.leads).toHaveLength(1);
    expect(raw.leads[0]).toMatchObject({ swarmId: "swarm-1", run: { id: "run-lead", title: "Rebuild the pricing page", taskId: "DEV-12", status: "waiting_helpers" }, spent: { costCents: 140, minutes: 22 } });
    expect(raw.leads[0]!.helpers).toHaveLength(3);
    expect(raw.pullRequests).toEqual([
      { repo: "acme/web", mountId: "mount-web", number: 482, title: "Annual plan toggle", url: "https://github.com/acme/web/pull/482", checks: "failing", watching: true, from: { kind: "task", id: "DEV-16", title: "Annual plan toggle" } },
      { repo: "acme/web", mountId: null, number: 480, title: "Pricing page copy", url: null, checks: "passing", watching: false, from: { kind: "chat", id: "chat-3", title: "Spring launch pricing" } },
    ]);
    expect(raw.runs).toHaveLength(3);
  });

  it("reads a local agent's swarm, which has no lead run", () => {
    const raw = parseInFlightRaw({ leads: [{ swarm: { id: "swarm-9" }, lead: null, agent: { id: "claude-code", name: "Claude Code" }, device: "Alex's MacBook Pro", helpers: [] }] });
    expect(raw.leads[0]).toMatchObject({ swarmId: "swarm-9", device: "Alex's MacBook Pro", run: { id: null, agent: { id: "claude-code", name: "Claude Code" }, budget: null }, spent: null });
  });

  it("reads anything else as empty lists", () => {
    expect(parseInFlightRaw(null)).toEqual({ cards: [], leads: [], pullRequests: [], runs: [] });
    expect(parseInFlightRaw({ leads: [{ swarm: {} }], pullRequests: [{ number: 3 }] })).toEqual({ cards: [], leads: [], pullRequests: [], runs: [] });
  });
});
