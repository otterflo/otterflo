import { describe, expect, it } from "vitest";
import { localTimeZone } from "../cron";
import {
  describeDraft,
  describeEvent,
  describeTrigger,
  eventSubject,
  newTrigger,
  toggleEvent,
  toggleGithub,
  triggerDraft,
  triggerInput,
  triggerProblem,
  triggersProblem,
  withSubject,
  type EventTriggerDraft,
  type GithubTriggerDraft,
  type ScheduleTriggerDraft,
} from "../triggers";

describe("trigger drafts", () => {
  it("turn into what the API takes, keeping saved ids", () => {
    const schedule = triggerDraft({ id: "s1", kind: "schedule", cron: "0 8 * * 1-5", timeZone: "Europe/London", nextAt: null });
    expect(triggerInput(schedule)).toEqual({ id: "s1", kind: "schedule", cron: "0 8 * * 1-5", timeZone: "Europe/London" });

    const event = triggerDraft({ id: "e1", kind: "event", on: ["task.status_changed"], path: null, status: ["done"] });
    expect(triggerInput(event)).toEqual({ id: "e1", kind: "event", on: ["task.status_changed"], path: null, status: ["done"] });

    const hook = triggerDraft({ id: "w1", kind: "webhook", hookId: "ofh_x", url: "http://api/v1/hooks/ofh_x" });
    expect(triggerInput(hook)).toEqual({ id: "w1", kind: "webhook" });
    expect(triggerInput(newTrigger("webhook"))).toEqual({ kind: "webhook" });
  });

  it("send a path only when one is typed, and statuses only for tasks moved", () => {
    const event = newTrigger("event") as EventTriggerDraft;
    expect(triggerInput({ ...event, path: "  " })).toMatchObject({ on: ["file.created", "file.updated"], path: null, status: null });
    expect(triggerInput({ ...event, path: " releases/*.md ", statuses: ["done"] })).toMatchObject({ path: "releases/*.md", status: null });
    expect(triggerInput({ ...event, on: ["task.status_changed"], statuses: ["in_review", "done"] })).toMatchObject({ status: ["in_review", "done"] });
    expect(triggerInput({ ...event, on: ["task.status_changed"], statuses: [] })).toMatchObject({ status: null });
  });

  it("switch between files and tasks", () => {
    const event = { ...(newTrigger("event") as EventTriggerDraft), path: "inbox/**" };
    expect(eventSubject(event)).toBe("file");
    const task = withSubject(event, "task");
    expect(task).toMatchObject({ on: ["task.status_changed"], statuses: ["done"], path: "" });
    expect(eventSubject(task)).toBe("task");
    expect(withSubject(task, "file")).toMatchObject({ on: ["file.created", "file.updated"], statuses: [] });
  });

  it("toggle changes in order, never leaving none", () => {
    const event = { ...(newTrigger("event") as EventTriggerDraft), on: ["file.updated" as const] };
    expect(toggleEvent(event, "file.created").on).toEqual(["file.created", "file.updated"]);
    expect(toggleEvent(event, "file.updated").on).toEqual(["file.updated"]);
    const moved = { ...event, on: ["task.created" as const, "task.status_changed" as const], statuses: ["done"] };
    expect(toggleEvent(moved, "task.status_changed")).toMatchObject({ on: ["task.created"], statuses: [] });
  });

  it("say what's wrong", () => {
    const schedule = newTrigger("schedule", "Europe/London") as ScheduleTriggerDraft;
    expect(triggerProblem(schedule)).toBeNull();
    expect(triggerProblem({ ...schedule, schedule: { ...schedule.schedule, repeat: "cron", cron: "*/2 * * * *" } })).toBe("A schedule may run at most every 5 minutes.");
    expect(triggerProblem({ ...schedule, schedule: { ...schedule.schedule, timeZone: "Nowhere/Here" } })).toBe("Pick a time zone.");
    expect(triggerProblem({ ...(newTrigger("event") as EventTriggerDraft), path: "x".repeat(201) })).toMatch(/200 characters/);
    expect(triggersProblem([])).toMatch(/Add a trigger/);
    expect(triggersProblem([newTrigger("webhook"), newTrigger("webhook")])).toBe("A routine has one webhook at most.");
    expect(triggersProblem(Array.from({ length: 6 }, () => newTrigger("event")))).toBe("A routine has at most 5 triggers.");
  });
});

describe("a GitHub trigger", () => {
  const saved = { id: "g1", kind: "github" as const, on: ["check.failed" as const] };

  it("goes into the editor and back with its id", () => {
    const draft = triggerDraft(saved);
    expect(draft).toMatchObject({ kind: "github", id: "g1", on: ["check.failed"] });
    expect(triggerInput(draft)).toEqual({ id: "g1", kind: "github", on: ["check.failed"] });
    expect(triggerInput(newTrigger("github"))).toEqual({ kind: "github", on: ["pull_request.comment", "check.failed"] });
  });

  it("listens to a comment, a failed check or both, never to nothing", () => {
    const draft = triggerDraft(saved) as GithubTriggerDraft;
    const both = toggleGithub(draft, "pull_request.comment");
    expect(both.on).toEqual(["pull_request.comment", "check.failed"]);
    expect(toggleGithub(both, "check.failed").on).toEqual(["pull_request.comment"]);
    expect(toggleGithub(draft, "check.failed")).toBe(draft);
    expect(triggerProblem(draft)).toBeNull();
    expect(triggersProblem([newTrigger("github"), newTrigger("github")])).toBe("A routine has one GitHub trigger at most.");
  });

  it("says itself in words", () => {
    expect(describeTrigger(saved)).toBe("When a check fails");
    expect(describeTrigger(saved, { short: true })).toBe("When a check fails");
    expect(describeTrigger({ ...saved, on: ["pull_request.comment", "check.failed"] })).toBe("When a pull request gets a comment or a check fails");
    expect(describeDraft(newTrigger("github"), "Development")).toBe("When a pull request gets a comment or a check fails");
    // An event of a newer server.
    expect(describeTrigger({ ...saved, on: ["pull_request.closed"] as never })).toBe("When something happens on GitHub");
  });
});

describe("triggers in words", () => {
  it("say events", () => {
    expect(describeEvent({ on: ["file.updated"], path: "releases/*.md" })).toBe("When a file changes · releases/*.md");
    expect(describeEvent({ on: ["file.created", "file.updated"], path: null })).toBe("When a file is added or changed");
    expect(describeEvent({ on: ["task.status_changed"], status: ["done"] })).toBe("When a task moves to Done");
    expect(describeEvent({ on: ["task.status_changed"], status: ["in_review", "done"] })).toBe("When a task moves to In review or Done");
    expect(describeEvent({ on: ["file.deleted", "task.created"] })).toBe("When a file is deleted or a task is created");
  });

  it("say saved triggers, short for the list", () => {
    const schedule = { id: "s", kind: "schedule" as const, cron: "0 8 * * 1-5", timeZone: "Europe/London", nextAt: null };
    expect(describeTrigger(schedule)).toBe("Every weekday, 8:00 AM London");
    // In a list, the zone only when it isn't the reader's.
    expect(describeTrigger({ ...schedule, timeZone: localTimeZone() }, { short: true })).toBe("Every weekday, 8:00 AM");
    expect(describeTrigger({ id: "w", kind: "webhook", hookId: "h", url: "u" })).toBe("When a webhook calls");
  });

  it("head each editor", () => {
    const event = { ...(newTrigger("event") as EventTriggerDraft), on: ["file.created" as const, "file.updated" as const], path: "incidents/" };
    expect(describeDraft(event, "Development")).toBe("When a file is added or changed · incidents/");
    expect(describeDraft({ ...event, path: "" }, "Development")).toBe("When a file is added or changed in Development");
    // Some of both, as an agent may set it.
    expect(describeDraft({ ...event, on: ["file.updated", "task.created"], path: "" }, "Development")).toBe("When a file changes or a task is created in Development");
    expect(describeDraft(newTrigger("webhook"), "Development")).toBe("");
  });
});
