import { describe, expect, it } from "vitest";
import { routinesPanelGroups } from "../panel-groups";
import type { Routine } from "../types";

const routine = (id: string, name: string, teamId: string, projectId: string | null = null, folderName = "Marketing"): Routine =>
  ({ id, name, folder: { teamId, projectId, name: folderName, path: projectId ? `/Marketing/projects/${folderName}` : `/${folderName}` } }) as unknown as Routine;

describe("Routines' side panel", () => {
  it("puts each routine under its project or at its teamspace, by name, and keeps teamspaces without any", () => {
    const groups = routinesPanelGroups(
      [{ id: "mkt" }, { id: "ops" }],
      [routine("r1", "Weekly digest", "mkt"), routine("r2", "Launch check", "mkt", "p1", "Spring launch"), routine("r3", "Agenda", "mkt"), routine("r4", "Orphan", "gone")],
    );
    const [mkt, ops] = groups.teams;
    expect(mkt!.projects.map((group) => [group.project.name, group.items.map((item) => item.id)])).toEqual([["Spring launch", ["r2"]]]);
    expect(mkt!.items.map((item) => item.name)).toEqual(["Agenda", "Weekly digest"]);
    expect(ops!.count).toBe(0);
    expect(groups.outside.map((item) => item.id)).toEqual(["r4"]);
  });
});
