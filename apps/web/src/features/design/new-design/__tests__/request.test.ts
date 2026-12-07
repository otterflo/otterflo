import { describe, expect, it } from "vitest";
import { fillInstruction, folderTrail, parentPath, requestStatus, requestTaskInput, requestTitle, suggestedSources } from "../request";

const plan = {
  teamId: "team-1",
  designName: "Social posts",
  designPath: "/Marketing/Spring launch/Social posts",
  reviewerId: "user-ps",
  agent: null,
  sources: [{ nodeId: "n1", name: "launch-plan.md", path: "/Marketing/Spring launch/launch-plan.md" }],
};

describe("design requests", () => {
  it("titles the task after the design", () => {
    expect(requestTitle("Social posts")).toBe("Design Social posts");
    expect(requestTitle("social-posts.design")).toBe("Design social-posts");
    expect(requestTitle("  ")).toBe("Design untitled");
  });

  it("makes a task labeled design, with the reviewer and the design's path", () => {
    const input = requestTaskInput(plan);
    expect(input).toMatchObject({
      teamId: "team-1",
      title: "Design Social posts",
      status: "todo",
      labels: ["design"],
      reviewer: "user:user-ps",
      design: "/Marketing/Spring launch/Social posts",
    });
    expect(input.assignee).toBeUndefined();
    expect(input.description).toContain("/Marketing/Spring launch/launch-plan.md");
  });

  it("assigns an assistant on the task, and leaves an agent that runs to the run", () => {
    const assistant = requestTaskInput({ ...plan, agent: { id: "cursor", kind: "assistant" } });
    expect(assistant.assignee).toBe("agent:cursor");
    expect(assistant.description).toMatch(/^Fill the design \/Marketing\/Spring launch\/Social posts from \/Marketing\/Spring launch\/launch-plan\.md\./);

    const runner = requestTaskInput({ ...plan, agent: { id: "claude-code", kind: "runner" } });
    expect(runner.assignee).toBeUndefined();
    expect(requestStatus({ id: "claude-code", kind: "runner" })).toBe("in_progress");
    expect(requestStatus({ id: "cursor", kind: "assistant" })).toBe("todo");
    expect(requestStatus(null)).toBe("todo");
  });

  it("leaves the reviewer out when there is none", () => {
    expect(requestTaskInput({ ...plan, reviewerId: null })).not.toHaveProperty("reviewer");
  });

  it("asks the agent to fill the design from the files", () => {
    expect(fillInstruction("/M/a.design", [])).toBe("Fill the design /M/a.design.");
    expect(fillInstruction("/M/a.design", plan.sources.concat({ nodeId: "n2", name: "b.md", path: "/M/b.md" }))).toBe(
      "Fill the design /M/a.design from /Marketing/Spring launch/launch-plan.md, /M/b.md.",
    );
  });

  it("suggests the open file in the folder, else its newest page", () => {
    const files = [
      { nodeId: "a", name: "notes.md", path: "/Marketing/Spring launch/notes.md", updatedAt: "2026-11-20T10:00:00Z" },
      { nodeId: "b", name: "launch-plan.md", path: "/Marketing/Spring launch/launch-plan.md", updatedAt: "2026-11-24T10:00:00Z" },
      { nodeId: "c", name: "photo.png", path: "/Marketing/Spring launch/photo.png", updatedAt: "2026-11-25T10:00:00Z" },
      { nodeId: "d", name: "elsewhere.md", path: "/Marketing/elsewhere.md", updatedAt: "2026-11-25T10:00:00Z" },
    ];
    expect(suggestedSources("/Marketing/Spring launch", files, "c")).toEqual([{ nodeId: "c", name: "photo.png", path: "/Marketing/Spring launch/photo.png" }]);
    expect(suggestedSources("/Marketing/Spring launch", files, "d").map((file) => file.nodeId)).toEqual(["b"]);
    expect(suggestedSources("/Marketing/Spring launch", files, null).map((file) => file.nodeId)).toEqual(["b"]);
    expect(suggestedSources("/Sales", files, null)).toEqual([]);
  });

  it("reads folder paths", () => {
    expect(parentPath("/Marketing/Spring launch/plan.md")).toBe("/Marketing/Spring launch");
    expect(parentPath("/Marketing")).toBe("/");
    expect(folderTrail("/Marketing/Spring launch")).toBe("Marketing / Spring launch");
  });
});
