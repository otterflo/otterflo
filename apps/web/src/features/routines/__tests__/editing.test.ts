import { describe, expect, it } from "vitest";
import { change, edit, follow, isUnsaved, meanwhile, onTop, settle } from "../editing";
import { emptyDraft, updateInput } from "../form";
import { newTrigger } from "../triggers";
import type { Routine } from "../types";

const routine: Routine = {
  id: "22222222-2222-4222-8222-222222222222",
  workspaceId: "ws",
  name: "Morning brief",
  description: "",
  folder: { teamId: "11111111-1111-4111-8111-111111111111", projectId: null, name: "Development", path: "/Development" },
  owner: { userId: "u1", name: "Alex Morgan" },
  agent: { id: "otterflo", name: "Otterflo agent", model: { provider: "anthropic", id: "claude-haiku-5-5" } },
  mode: "auto",
  budget: { maxCostCents: 200, maxMinutes: null },
  instruction: "Summarize yesterday.\nKeep it short.\nLink everything.",
  action: { kind: "chat", chatId: "c1" },
  triggers: [{ id: "s1", kind: "schedule", cron: "0 8 * * 1-5", timeZone: "Europe/London", nextAt: null }],
  limits: { maxLanesAtOnce: 3, maxRunsPerDay: 24 },
  lanes: [],
  keeper: null,
  combinedInto: null,
  state: "active",
  pausedReason: null,
  pausedAt: null,
  pausedBy: null,
  runsToday: 3,
  nextRunAt: null,
  lastFiring: null,
  canEdit: true,
  canManage: true,
  createdAt: "2026-11-02T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
};

const says = (instruction: string): Routine => ({ ...routine, instruction });

describe("instructions two people write in", () => {
  const mine = change(edit(routine), { instruction: "Summarize the week.\nKeep it short.\nLink everything." });
  const theirs = says("Summarize yesterday.\nKeep it short.\nLink everything, the bugs first.");

  it("has both when they wrote in different lines", () => {
    expect(meanwhile(mine, theirs)).toBe("other lines");
    expect(updateInput(onTop(mine, theirs), theirs)).toEqual({ instruction: "Summarize the week.\nKeep it short.\nLink everything, the bugs first." });
  });

  it("leaves the words under the cursor alone while the routine changes", () => {
    const after = follow(mine, theirs);
    expect(after.draft.instruction).toBe(mine.draft.instruction);
    // What they began from is still what the two are told apart by, also after more changes.
    expect(meanwhile(after, theirs)).toBe("other lines");
    expect(onTop(follow(after, { ...theirs, name: "Daily brief" }), theirs).instruction).toContain("the bugs first");
  });

  it("says so when they wrote in the same line, and the person's words win", () => {
    const clash = says("Summarize the month.\nKeep it short.\nLink everything.");
    expect(meanwhile(mine, clash)).toBe("same lines");
    expect(onTop(mine, clash).instruction).toBe("Summarize the week.\nKeep it short.\nLink everything.");
  });

  it("follows the routine until somebody writes, and again once they took it back", () => {
    expect(follow(edit(routine), theirs).draft.instruction).toBe(theirs.instruction);
    const back = change(mine, { instruction: routine.instruction });
    expect(meanwhile(back, theirs)).toBeNull();
    expect(follow(back, theirs).draft.instruction).toBe(theirs.instruction);
    // The same words by two people are no change of theirs.
    expect(follow(mine, says(mine.draft.instruction)).written).toBeNull();
  });

  it("has nothing to say about other changes", () => {
    expect(meanwhile(change(edit(routine), { name: "Daily brief" }), theirs)).toBeNull();
    expect(updateInput(onTop(change(edit(routine), { name: "Daily brief" }), theirs), theirs)).toEqual({ name: "Daily brief" });
  });
});

describe("leaving with something unsaved", () => {
  it("asks once the person changed something, and not when they put it back", () => {
    expect(isUnsaved(edit(routine))).toBe(false);
    const renamed = change(edit(routine), { name: "Daily brief" });
    expect(isUnsaved(renamed)).toBe(true);
    expect(isUnsaved(change(renamed, { name: "Morning brief" }))).toBe(false);
    // An agent gave it the same name meanwhile: nothing is left to save.
    expect(isUnsaved(follow(renamed, { ...routine, name: "Daily brief" }))).toBe(false);
  });

  it("doesn't ask about what filled itself in", () => {
    const start = emptyDraft({ teamId: "t1", timeZone: "UTC" });
    const filled = settle(edit(null, start), { agentId: "otterflo", modelKey: "anthropic/claude-haiku-5-5" });
    expect(isUnsaved(filled)).toBe(false);
    expect(isUnsaved(change(filled, { name: "" }))).toBe(false);
    expect(isUnsaved(change(filled, { instruction: "Read the bugs." }))).toBe(true);
    expect(isUnsaved(change(filled, { triggers: [...start.triggers, newTrigger("webhook")] }))).toBe(true);
    // Moved off a runner its owner may not use anymore: that goes with the next save.
    expect(isUnsaved(settle(edit({ ...routine, agent: { ...routine.agent, where: "runner:r1" } }), { where: null }))).toBe(false);
  });
});
