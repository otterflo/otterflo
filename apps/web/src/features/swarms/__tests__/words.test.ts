import { describe, expect, it } from "vitest";
import { DONE, EVERY_STATE, FAILED, HIDDEN, MERGED, NEEDS_YOU, PENDING, PR_FAILING, QUEUED, READY, STOPPED, THREE, WORKING, helper } from "../fixtures";
import { parseEstimate } from "../parse";
import {
  agentsSummary,
  agentsText,
  changedText,
  estimateLine,
  goingCount,
  hiddenRowText,
  leadGroupTitle,
  mergeBranchesText,
  minutesText,
  money,
  needsYouCount,
  needsYouText,
  placesLine,
  planWarning,
  poolLine,
  privateContextLine,
  reservedLine,
  rowWords,
  standingWord,
  startedByText,
  startedFromText,
  startedTitle,
  startQuestion,
  startSummary,
  stepsText,
  stopQuestion,
  waitingLine,
  waitsText,
} from "../words";

const ALEX = { name: "Alex Morgan", isViewer: true };
const words = (row: Parameters<typeof rowWords>[0], person: Parameters<typeof rowWords>[1] = ALEX, task: Parameters<typeof rowWords>[2] = null) => {
  const { label, detail } = rowWords(row, person, task);
  return detail ? `${label} · ${detail}` : label;
};

describe("how a subagent stands, as screens say it", () => {
  it("says each state in words", () => {
    expect(words(PENDING)).toBe("Waiting for a place");
    expect(words(QUEUED)).toBe("Starting · Waiting for Alex's MacBook Pro");
    expect(words(WORKING)).toBe("Working · Edit PricingTable.tsx");
    expect(words(NEEDS_YOU)).toBe("Waiting for you · Wants to push its branch");
    expect(words(READY)).toBe("In review");
    expect(words(PR_FAILING)).toBe("PR open · checks failing");
    expect(words(DONE)).toBe("In review");
    expect(words(MERGED)).toBe("Done");
    expect(words(FAILED)).toBe("Failed");
    expect(words(STOPPED)).toBe("Stopped");
  });

  it("names whom a card waits for when that isn't the reader", () => {
    expect(words(NEEDS_YOU, { name: "Alex Morgan", isViewer: false })).toBe("Waiting for Alex · Wants to push its branch");
    expect(waitsText(null)).toBe("Waiting for an answer");
  });

  it("says what a card asks for, never the tool's own name", () => {
    const asks = (tool: string) => rowWords(helper({ helper: "DEV-1", state: "needs_person", waitingFor: { kind: "approval", tool } })).detail;
    expect(asks("ask_person")).toBe("Has a question");
    expect(asks("ask_to_merge")).toBe("Wants to merge its pull request");
    expect(asks("run_plugin_api")).toBe("Wants to use an app");
    expect(asks("Bash")).toBe("Running a command");
    expect(rowWords(helper({ helper: "DEV-1", state: "needs_person", waitingFor: null })).detail).toBeNull();
  });

  it("says Starting while its place is asleep or its plan signed out, and Working before its first step", () => {
    expect(words(helper({ helper: "DEV-1", state: "queued", waitingFor: { kind: "sign_in", agent: "Claude Code" } }))).toBe("Starting · Claude Code needs signing in");
    expect(words(helper({ helper: "DEV-2", state: "queued", waitingFor: null }))).toBe("Starting");
    expect(words(helper({ helper: "DEV-3", state: "working", progress: { steps: 1, lastStep: null, lastEventAt: null } }))).toBe("Working");
    expect(words(helper({ helper: "DEV-4", state: "working", progress: null }))).toBe("Working");
    // How far it is stands in the tooltip.
    expect(stepsText(WORKING)).toBe("14 steps");
    expect(stepsText({ progress: { steps: 1, lastStep: null, lastEventAt: null } })).toBe("1 step");
    expect(stepsText({ progress: null })).toBeNull();
  });

  it("says how a finished one's task stands, once that is known, and its pull request while that is open", () => {
    const review = (patch: object) => helper({ helper: "DEV-5", state: "finished", review: { files: 3, kept: 0, rewound: 0, lines: { added: 10, removed: 2 }, pullRequest: null, ...patch } });
    expect(words(review({}))).toBe("In review");
    expect(words(review({}), ALEX, "done")).toBe("Done");
    expect(words(review({}), ALEX, "canceled")).toBe("Canceled");
    expect(words(review({ files: 0, lines: null }))).toBe("Done");
    expect(words(review({ files: 0, lines: null }), ALEX, "in_review")).toBe("In review");
    expect(words(review({ pullRequest: { number: 7, state: "open", checks: "passing" } }), ALEX, "in_review")).toBe("PR open · checks passing");
    expect(words(review({ pullRequest: { number: 7, state: "open", checks: "pending" } }))).toBe("PR open · checks running");
    expect(words(review({ pullRequest: { number: 7, state: "merged", checks: null } }))).toBe("Done");
    expect(words(review({ pullRequest: { number: 7, state: "closed", checks: null } }))).toBe("In review");
    expect(words(helper({ helper: "DEV-6", state: "finished", review: null }))).toBe("Done");
  });

  it("says what one changed, however much of it was kept before", () => {
    expect(changedText(READY.review)).toBe("3 files changed +142 −8");
    expect(changedText({ files: 1, kept: 1, rewound: 0, lines: null, pullRequest: null })).toBe("1 file changed");
    expect(changedText({ files: 1, kept: 0, rewound: 0, lines: { added: 46, removed: 0 }, pullRequest: null })).toBe("1 file changed +46");
    expect(changedText({ files: 0, kept: 0, rewound: 0, lines: null, pullRequest: null })).toBeNull();
    expect(changedText(null)).toBeNull();
  });

  it("is amber only for the person it waits for, and red only when something went wrong", () => {
    expect(rowWords(NEEDS_YOU, ALEX).tone).toBe("waiting");
    expect(rowWords(NEEDS_YOU, { name: "Alex Morgan", isViewer: false }).tone).toBe("quiet");
    expect(rowWords(NEEDS_YOU).tone).toBe("quiet");
    expect(rowWords(PR_FAILING).tone).toBe("bad");
    expect(rowWords(FAILED).tone).toBe("bad");
    for (const row of [PENDING, QUEUED, WORKING, READY, DONE, MERGED, STOPPED]) expect(rowWords(row, ALEX).tone).toBe("quiet");
  });
});

describe("a closed card's line", () => {
  it("says how many there are, and how many ended", () => {
    expect(agentsSummary([WORKING])).toBe("1 subagent");
    expect(agentsSummary(THREE)).toBe("3 subagents, 1 done");
    expect(agentsSummary([READY, DONE, FAILED, WORKING])).toBe("4 subagents, 2 done, 1 failed");
    expect(agentsSummary([READY, DONE])).toBe("2 subagents, all done");
    expect(agentsSummary([READY])).toBe("1 subagent, done");
    expect(agentsSummary([FAILED, STOPPED, READY])).toBe("3 subagents, 1 done, 1 failed, 1 stopped");
    // One hidden from the reader counts as the API says it stands.
    expect(agentsSummary([READY, HIDDEN])).toBe("2 subagents, 1 done");
  });
});

describe("counts", () => {
  it("counts the agents that need the person, never one hidden from them", () => {
    expect(needsYouCount(EVERY_STATE)).toBe(1);
    expect(needsYouText(needsYouCount([NEEDS_YOU, { ...NEEDS_YOU, helper: "DEV-30" }]))).toBe("2 need you");
    expect(needsYouText(1)).toBe("1 needs you");
    expect(needsYouText(0)).toBeNull();
  });

  it("counts the agents still going, hidden ones by the state the API gives them", () => {
    expect(goingCount(THREE)).toBe(2);
    expect(goingCount([PENDING, QUEUED, WORKING, NEEDS_YOU, READY, FAILED, STOPPED, HIDDEN])).toBe(5);
  });

  it("says what a waiting lead waits for", () => {
    expect(waitingLine(2, 3)).toBe("Waiting for 2 of 3 subagents");
    expect(waitingLine(1, 1)).toBe("Waiting for 1 of 1 subagent");
  });
});

describe("money and minutes", () => {
  it("writes money with cents, as the contract does", () => {
    expect(money(140)).toBe("$1.40");
    expect(money(500)).toBe("$5.00");
    expect(money(-3)).toBe("$0.00");
  });

  it("says the pool: spent of the lead's budget, then minutes", () => {
    expect(poolLine({ spentCents: 140, maxCostCents: 500, spentMinutes: 22, maxMinutes: 60 })).toBe("$1.40 of $5.00 · 22 of 60 min");
    // A plan's pool has no money in it.
    expect(poolLine({ spentCents: 0, maxCostCents: 0, spentMinutes: 9, maxMinutes: 60 })).toBe("9 of 60 min");
  });

  it("says what the agents going may still spend", () => {
    expect(reservedLine({ cents: 240, minutes: 30 }, 2)).toBe("Up to $2.40 and 30 min for 2 subagents");
    expect(reservedLine({ cents: 0, minutes: 0 }, 2)).toBeNull();
    expect(reservedLine({ cents: 100, minutes: 5 }, 0)).toBeNull();
    expect(minutesText(65)).toBe("1 h 5 min");
    expect(minutesText(120)).toBe("2 h");
  });
});

describe("the start card's words", () => {
  const cloud = parseEstimate({ helpers: 4, maxCostCents: 400, maxMinutes: 60, sandboxMinutes: 60, places: [{ where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" }, helpers: 4 }], plan: null, includedMinutesLeft: 540 })!;
  const plan = parseEstimate({ helpers: 3, maxCostCents: 0, maxMinutes: 45, sandboxMinutes: 0, places: [{ where: "mac:m-1", name: "Alex's MacBook Pro", billing: { model: "plan", compute: "own" }, helpers: 3 }], plan: { name: "Claude plan", sessionsAtOnce: 3 }, includedMinutesLeft: null })!;

  it("says the estimate as the contract writes it", () => {
    expect(estimateLine(cloud, "Acme")).toBe("Up to 4 subagents · up to $4.00 and 60 minutes · in Otterflo cloud on Acme's keys · up to 60 of the 540 included minutes left this month");
    expect(estimateLine(plan, "Acme")).toBe("Up to 3 subagents · up to 45 minutes · on your Claude plan · 3 sessions at once with this one");
  });

  it("asks and sums up: from this run's budget", () => {
    expect(startQuestion(3)).toBe("Start 3 subagents?");
    expect(startQuestion(1)).toBe("Start 1 subagent?");
    const three = parseEstimate({ helpers: 3, maxCostCents: 300, maxMinutes: 45, sandboxMinutes: 45, places: [{ where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" }, helpers: 3 }], plan: null, includedMinutesLeft: 540 });
    expect(startSummary({ estimate: three, pool: { maxCostCents: 500, maxMinutes: 60 }, plan: null })).toBe("Up to $3.00 and 45 minutes of Otterflo cloud time, from this run's $5.00 and 60 minutes.");
    expect(startSummary({ estimate: null, pool: null, plan: null })).toBeNull();
    expect(startSummary({ estimate: plan, pool: { maxCostCents: 0, maxMinutes: 60 }, plan: { name: "Claude plan", sessionsAtOnce: 3 } })).toBe("Up to 45 minutes on your Claude plan, from this run's 60 minutes.");
  });

  it("warns about one plan's limits, and says who will see the tasks", () => {
    expect(planWarning({ name: "Claude plan", sessionsAtOnce: 4 }, 3)).toBe("This runs 3 subagents on your Claude plan at once, with this run: 4 sessions drawing on one plan's 5-hour limit.");
    expect(privateContextLine({ used: ["/Finance", "sam@acme.example"], team: "Sales", text: null }, 3)).toBe(
      "This chat used /Finance and sam@acme.example, which some of Sales can't open. Everyone on Sales will see these 3 tasks and what the subagents do on them.",
    );
    expect(privateContextLine({ used: [], team: "Sales", text: "The API's own words." }, 1)).toBe("The API's own words.");
  });
});

describe("screen words", () => {
  it("never says helper, swarm, raft or sandbox", () => {
    const lines = [
      startedTitle("Claude Code", 3),
      stopQuestion("Claude Code", 3),
      stopQuestion("Claude Code", 1),
      hiddenRowText("Sales"),
      startedFromText({ leadTaskId: "DEV-12", startedFor: "Alex Morgan" }),
      startedFromText({ leadTaskId: null, startedFor: "Alex Morgan" }),
      startedByText("OpenCode", "Claude Code", "Alex Morgan"),
      leadGroupTitle("Claude Code", "Alex Morgan", 3),
      agentsText(2),
      ...EVERY_STATE.filter((row) => !("hidden" in row)).map((row) => words(row as never)),
    ];
    expect(lines).toEqual(expect.arrayContaining(["Claude Code started 3 subagents", "Stop Claude Code and the 3 subagents it started?", "A run in Sales", "Started from DEV-12"]));
    for (const line of lines) expect(line).not.toMatch(/helper|swarm|raft|sandbox/i);
    expect(stopQuestion("Claude Code", 1)).toBe("Stop Claude Code and the subagent it started?");
    expect(startedFromText({ leadTaskId: null, startedFor: "Alex Morgan" })).toBe("Started from a chat for Alex Morgan");
    expect(startedByText("OpenCode", "Claude Code", "Alex Morgan")).toBe("OpenCode, started by Claude Code for Alex Morgan");
    expect(leadGroupTitle("Claude Code", "Alex Morgan", 3)).toBe("Claude Code for Alex Morgan · 3 subagents it started");
  });

  it("says a standing lead's state", () => {
    expect(standingWord({ kind: "waiting", going: 2, total: 5 })).toBe("Waiting on 2 of 5");
    expect(standingWord({ kind: "needs_you" })).toBe("Waiting for you");
    expect(standingWord({ kind: "working" })).toBe("Working");
    expect(standingWord({ kind: "idle" })).toBe("Idle");
  });

  it("says the runs going now by place", () => {
    expect(placesLine([{ name: "Alex's MacBook Pro", kind: "mac", count: 3 }, { name: "Otterflo cloud", kind: "cloud", count: 5 }])).toBe("3 on Alex's MacBook Pro, 5 in Otterflo cloud");
  });
});

describe("a merge card's branches", () => {
  it("says what merges into what, and who opened it", () => {
    expect(mergeBranchesText({ headBranch: "otterflo/DEV-12-annual-plan-toggle", baseBranch: "main", author: "sam-taylor" })).toBe("otterflo/DEV-12-annual-plan-toggle into main · by sam-taylor");
    expect(mergeBranchesText({ headBranch: null, baseBranch: "main", author: null })).toBe("Into main");
    expect(mergeBranchesText({ headBranch: null, baseBranch: null, author: null })).toBeNull();
  });
});
