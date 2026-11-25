import { describe, expect, it } from "vitest";
import { parseTasksPath } from "../task-paths";

const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const HEX = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";

describe("parseTasksPath", () => {
  it("reads each task screen under the workspace, by id", () => {
    expect(parseTasksPath("/w/fernway/tasks")).toEqual({ view: "my-tasks" });
    expect(parseTasksPath(`/w/fernway/tasks/teams/marketing-${HEX}`)).toEqual({ view: "team", teamId: ID });
    expect(parseTasksPath(`/w/fernway/tasks/teams/renamed-${HEX}/projects`)).toEqual({ view: "team-projects", teamId: ID });
    expect(parseTasksPath(`/w/fernway/projects/spring-launch-${HEX}`)).toEqual({ view: "project", projectId: ID });
    expect(parseTasksPath("/w/fernway/tasks/MKT-12")).toEqual({ view: "task", taskId: "MKT-12" });
    expect(parseTasksPath("/w/fernway/tasks/MKT-12/draft-launch-emails")).toEqual({ view: "task", taskId: "MKT-12" });
  });

  it("is elsewhere for other pages and broken addresses", () => {
    expect(parseTasksPath("/w/fernway")).toEqual({ view: "elsewhere" });
    expect(parseTasksPath("/w/fernway/chats")).toEqual({ view: "elsewhere" });
    expect(parseTasksPath("/w/fernway/projects/no-id")).toEqual({ view: "elsewhere" });
    expect(parseTasksPath("/w/fernway/tasks/teams/no-id")).toEqual({ view: "elsewhere" });
    // Old links without /w/ are redirected before any screen reads them.
    expect(parseTasksPath("/tasks/MKT-12")).toEqual({ view: "elsewhere" });
  });
});
