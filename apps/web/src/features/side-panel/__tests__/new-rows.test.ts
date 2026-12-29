import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { at } from "@/lib/links";
import { NEW_CHAT_TARGET } from "@/features/chats/side-panel";
import { openNewDesignIn } from "@/features/design/designs/side-panel";
import { closeNewDesign, newDesignFolder } from "@/features/design/new-design/store";
import { BROWSE_ALL } from "@/features/plugins/side-panel";
import { newRoutineTarget } from "@/features/routines/side-panel";
import { newTaskDefaults, openNewProject, openNewTask } from "@/features/tasks/side-panel";
import { tasksUi, tasksUiState } from "@/features/tasks/tasks-ui";
import { NewRow } from "../activity-side-panel";

/*
 * "+ New …" rows (2026-12-08): the first pinned rows of every side panel, one component in the
 * action blue with a plus, each opening its activity's own flow.
 */

describe("the + New row", () => {
  it("is the plus and the name in the action blue, unselected, and opens on a click", () => {
    const out = renderToStaticMarkup(createElement(NewRow, { label: "New task", onOpen: () => {} }));
    expect(out).toContain("data-new-row");
    expect(out).toContain("New task");
    expect(out).toContain("text-action");
    expect(out).toContain("<svg");
    expect(out).not.toContain("aria-current");
  });

  it("shows selected, in the selected color, where it is the page (a new chat)", () => {
    const out = renderToStaticMarkup(createElement(NewRow, { label: "New chat", selected: true, onOpen: () => {} }));
    expect(out).toContain('aria-current="page"');
    expect(out).toContain(" bg-selected-row ");
    expect(out).not.toContain(" text-action ");
  });
});

describe("each + New row opens its flow", () => {
  beforeEach(() => {
    tasksUi.closeQuickCreate();
    tasksUi.closeCreateProject();
    closeNewDesign();
  });

  it("Tasks: + New task opens the composer in the teamspace and project in view", () => {
    // On My tasks it is the person's own, or it would be gone from the page at once.
    expect(newTaskDefaults({ view: "my-tasks" }, {})).toEqual({ mine: true });
    expect(newTaskDefaults({ view: "team", teamId: "mkt" }, {})).toEqual({ teamId: "mkt" });
    expect(newTaskDefaults({ view: "project", projectId: "p1" }, { project: { id: "p1", teamId: "mkt" } })).toEqual({ teamId: "mkt", projectId: "p1" });
    expect(newTaskDefaults({ view: "task", taskId: "MKT-3" }, { task: { teamId: "mkt", projectId: null } })).toEqual({ teamId: "mkt" });
    openNewTask({ teamId: "mkt", projectId: "p1" });
    expect(tasksUiState().quickCreate).toEqual({ teamId: "mkt", projectId: "p1" });
  });

  it("Tasks: + New project opens the new project dialog in the teamspace in view", () => {
    openNewProject({ teamId: "mkt", projectId: "p1" });
    expect(tasksUiState().createProject).toEqual({ teamId: "mkt" });
    openNewProject({});
    expect(tasksUiState().createProject).toEqual({});
  });

  it("Design: + New design opens the New design dialog for the person's Private", () => {
    expect(openNewDesignIn(null)).toBe(false);
    expect(newDesignFolder()).toBeNull();
    expect(openNewDesignIn({ id: "private-root" })).toBe(true);
    expect(newDesignFolder()).toBe("private-root");
  });

  it("Routines: + New routine opens the editor in the teamspace in view", () => {
    expect(newRoutineTarget("mkt")).toEqual({ ...at.newRoutine(), search: { team: "mkt" } });
    expect(newRoutineTarget(undefined)).toEqual({ ...at.newRoutine(), search: {} });
  });

  it("Chats: + New chat opens the Chats page with a new chat", () => {
    expect(NEW_CHAT_TARGET).toEqual(at.chats());
  });

  it("Plugins: + Add a custom plugin falls back to the Plugins page", () => {
    expect(BROWSE_ALL).toEqual({ to: "/w/$workspace/plugins", search: {} });
  });
});
