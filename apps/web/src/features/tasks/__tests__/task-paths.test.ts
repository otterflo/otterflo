import { describe, expect, it } from "vitest";
import { NO_PROJECT, parseTasksPath, validateTeamTasksSearch } from "../task-paths";

const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const HEX = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";

describe("parseTasksPath", () => {
  it("reads each task screen under the workspace, by id", () => {
    expect(parseTasksPath("/w/acme/tasks")).toEqual({ view: "my-tasks" });
    expect(parseTasksPath("/w/acme/tasks/due")).toEqual({ view: "due" });
    expect(parseTasksPath("/w/acme/tasks/all")).toEqual({ view: "all-tasks" });
    expect(parseTasksPath("/w/acme/tasks/projects")).toEqual({ view: "all-projects" });
    expect(parseTasksPath(`/w/acme/tasks/teams/marketing-${HEX}`)).toEqual({ view: "team", teamId: ID });
    expect(parseTasksPath(`/w/acme/tasks/teams/renamed-${HEX}/projects`)).toEqual({ view: "team-projects", teamId: ID });
    expect(parseTasksPath(`/w/acme/projects/spring-launch-${HEX}`)).toEqual({ view: "project", projectId: ID });
    expect(parseTasksPath("/w/acme/tasks/MKT-12")).toEqual({ view: "task", taskId: "MKT-12" });
    expect(parseTasksPath("/w/acme/tasks/MKT-12/draft-launch-emails")).toEqual({ view: "task", taskId: "MKT-12" });
  });

  it("is elsewhere for other pages and broken addresses", () => {
    expect(parseTasksPath("/w/acme")).toEqual({ view: "elsewhere" });
    expect(parseTasksPath("/w/acme/chats")).toEqual({ view: "elsewhere" });
    expect(parseTasksPath("/w/acme/projects/no-id")).toEqual({ view: "elsewhere" });
    expect(parseTasksPath("/w/acme/tasks/teams/no-id")).toEqual({ view: "elsewhere" });
    // Old links without /w/ are redirected before any screen reads them.
    expect(parseTasksPath("/tasks/MKT-12")).toEqual({ view: "elsewhere" });
  });
});

describe("a board's own address", () => {
  it("says whether it is a list, and which project's tasks it shows", () => {
    expect(validateTeamTasksSearch({ view: "list", project: "p1" })).toEqual({ view: "list", project: "p1" });
    expect(validateTeamTasksSearch({ project: NO_PROJECT })).toEqual({ view: undefined, project: "none" });
  });

  it("leaves out what it doesn't know, and never speaks of the chat beside the page", () => {
    expect(validateTeamTasksSearch({ view: "gantt", project: 7, chat: "c1" })).toEqual({ view: undefined, project: undefined });
    expect(validateTeamTasksSearch({ project: "" })).toEqual({ view: undefined, project: undefined });
    expect(Object.keys(validateTeamTasksSearch({ chat: "c1" }))).not.toContain("chat");
  });
});
