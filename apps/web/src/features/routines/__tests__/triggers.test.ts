import { describe, expect, it } from "vitest";
import {
  describeDraft,
  describeEvent,
  describeTrigger,
  eventSubject,
  newTrigger,
  toggleEvent,
  triggerDraft,
  triggerInput,
  triggerProblem,
  triggersProblem,
  withSubject,
  type EventTriggerDraft,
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

describe("triggers in words", () => {
  it("say events", () => {
    expect(describeEvent({ on: ["file.updated"], path: "releases/*.md" })).toBe("File changed · releases/*.md");
    expect(describeEvent({ on: ["file.created", "file.updated"], path: null })).toBe("File added or changed");
    expect(describeEvent({ on: ["task.status_changed"], status: ["done"] })).toBe("Task moved to Done");
    expect(describeEvent({ on: ["task.status_changed"], status: ["in_review", "done"] })).toBe("Task moved to In review or Done");
    expect(describeEvent({ on: ["file.deleted", "task.created"] })).toBe("File deleted, task created");
  });

  it("say saved triggers, short for the list", () => {
    const schedule = { id: "s", kind: "schedule" as const, cron: "0 8 * * 1-5", timeZone: "Europe/London", nextAt: null };
    expect(describeTrigger(schedule)).toBe("Weekdays at 8:00, London");
    expect(describeTrigger(schedule, { short: true })).toBe("Weekdays 8:00, London");
    expect(describeTrigger({ id: "w", kind: "webhook", hookId: "h", url: "u" })).toBe("Webhook");
  });

  it("head each editor", () => {
    const event = { ...(newTrigger("event") as EventTriggerDraft), on: ["file.created" as const, "file.updated" as const], path: "incidents/" };
    expect(describeDraft(event, "Development")).toBe("When a file in incidents/ is added or changed");
    expect(describeDraft({ ...event, path: "" }, "Development")).toBe("When a file in Development is added or changed");
    expect(describeDraft(newTrigger("webhook"), "Development")).toBe("Its URL and secret appear once you save");
  });
});
