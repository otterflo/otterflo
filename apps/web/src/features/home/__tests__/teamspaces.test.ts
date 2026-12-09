import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import type { Project } from "@/features/tasks/types";
import { progressLine, progressShare, statusLine, teamProjects, teamspaceCards } from "../teamspaces";

const NOW = new Date(2026, 11, 8, 15, 0);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const by = { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null };
const team = (patch: Partial<Team>): Team => ({ id: "t", name: "T", key: "T", color: "indigo", icon: "home", rootId: "r", isGeneral: false, memberCount: 3, isMember: true, ...patch });
const GENERAL = team({ id: "t-general", name: "General", key: "GEN", rootId: "r-general", isGeneral: true });
const SALES = team({ id: "t-sales", name: "Sales", key: "SAL", rootId: "r-sales" });
const OPS = team({ id: "t-ops", name: "Ops", key: "OPS", rootId: "r-ops" });
const folder = (id: string, parentId: string | null, rootId: string, name: string): TreeNode => ({ id, parentId, rootId, kind: "folder", name, path: "", updatedAt: ago(100), updatedBy: by });
const NODES: TreeNode[] = [
  folder("r-general", null, "r-general", "General"),
  folder("r-sales", null, "r-sales", "Sales"),
  folder("p-sales", "r-sales", "r-sales", "Projects"),
  folder("q1", "p-sales", "r-sales", "Q1 outreach"),
  folder("renewals", "p-sales", "r-sales", "Renewals"),
  folder("hidden", "p-sales", "r-sales", ".otterflo-demo"),
  folder("r-ops", null, "r-ops", "Ops"),
  folder("p-ops", "r-ops", "r-ops", "projects"),
];
const STATE = loadTree(emptyTree, { full: true, cursor: "1", removed: [], nodes: NODES });
const PROJECT: Project = { id: "pr-1", teamId: "t-sales", name: "Q1 outreach", status: null, lead: null, targetDate: null, path: "/Sales/Projects/Q1 outreach", nodeId: "q1", progress: { done: 5, total: 12 }, error: null };

describe("a teamspace's projects", () => {
  it("are the folders in its Projects folder, by name, never hidden ones, with their progress", () => {
    const projects = teamProjects(STATE, SALES, [PROJECT]);
    expect(projects.map((project) => project.name)).toEqual(["Q1 outreach", "Renewals"]);
    expect(projects[0]!.progress).toEqual({ done: 5, total: 12 });
    expect(projects[1]!.progress).toBeNull();
  });

  it("read a lowercase projects folder too, and none without one", () => {
    expect(teamProjects(STATE, OPS)).toEqual([]);
    expect(teamProjects(STATE, GENERAL)).toEqual([]);
  });

  it("say their progress plainly", () => {
    expect(progressLine({ done: 5, total: 12 })).toBe("12 tasks · 5 done");
    expect(progressLine({ done: 0, total: 0 })).toBe("No tasks yet");
    expect(progressShare({ done: 6, total: 8 })).toBe(0.75);
    expect(progressShare(null)).toBe(0);
  });
});

describe("a teamspace card's status", () => {
  const change = (minutes: number, byMe = false) => ({ rootId: "r-sales", path: "/Sales/Projects/Q1 outreach/plan.md", at: ago(minutes), byMe });
  it("says what waits first, then today's updates, then comments, then the last change", () => {
    expect(statusLine({ waiting: 1, activity: [change(5)], comments: [], now: NOW })).toBe("Waiting on your OK");
    expect(statusLine({ waiting: 0, activity: [change(5), change(30), change(60, true)], comments: [], now: NOW })).toBe("2 updates today");
    expect(statusLine({ waiting: 0, activity: [], comments: [{ rootId: "r-sales", author: "Sam Taylor", byMe: false, at: ago(5) }, { rootId: "r-sales", author: "Sam Taylor", byMe: false, at: ago(9) }], now: NOW })).toBe("2 comments from Sam");
    expect(statusLine({ waiting: 0, activity: [change(60, true)], comments: [], now: NOW })).toBe("Last change 1h ago");
    expect(statusLine({ waiting: 0, activity: [], comments: [], now: NOW })).toBe("Nothing new this week");
  });

  it("shows the person's teamspaces but General, busiest first, with the project that moved last", () => {
    const cards = teamspaceCards({
      teams: [GENERAL, SALES, OPS, team({ id: "t-x", name: "Legal", rootId: "r-x", isMember: false })],
      state: STATE,
      projects: [PROJECT],
      activity: [change(5)],
      comments: [],
      waitingByKey: new Map([["SAL", 1]]),
      now: NOW,
    });
    expect(cards.map((card) => card.team.name)).toEqual(["Sales", "Ops"]);
    expect(cards[0]!.project?.name).toBe("Q1 outreach");
    expect(cards[0]!.status).toBe("Waiting on your OK");
    expect(cards[1]!.project).toBeNull();
  });

  it("shows General when it is the only one", () => {
    const cards = teamspaceCards({ teams: [GENERAL], state: STATE, projects: [], activity: [], comments: [], waitingByKey: new Map(), now: NOW });
    expect(cards.map((card) => card.team.name)).toEqual(["General"]);
  });
});
