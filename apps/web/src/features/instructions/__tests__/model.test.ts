import { describe, expect, it } from "vitest";
import {
  askerLine,
  authorLine,
  diffCounts,
  diffRows,
  expiresText,
  firstLines,
  handledLabel,
  instructionsRows,
  layerTitle,
  limitText,
  needsYou,
  outcomeLine,
  requestTitle,
  teamFilePath,
  versionDetail,
  within,
} from "../model";
import type { InstructionsRequest, InstructionVersion } from "../types";

const request = (over: Partial<InstructionsRequest> = {}): InstructionsRequest => ({
  id: "r1",
  kind: "instructions_request",
  scope: "workspace",
  team: null,
  diff: "  Write in American English.\n- Keep it short.\n+ Keep it short and plain.\n…",
  reason: "Plainer answers.",
  asker: { person: { userId: "u2", name: "Sam Taylor" }, agent: { id: "claude-code", name: "Claude Code" }, device: "Sam’s Mac", runId: null },
  status: "pending",
  decidedBy: null,
  message: null,
  version: null,
  createdAt: "2026-11-28T10:00:00.000Z",
  expiresAt: "2026-12-05T10:00:00.000Z",
  handledAt: null,
  doneAt: null,
  ...over,
});

const version = (over: Partial<InstructionVersion> = {}): InstructionVersion => ({
  version: 2,
  content: "x",
  reason: null,
  restoredFrom: null,
  createdAt: "2026-11-28T10:00:00.000Z",
  createdBy: { userId: "u1", name: "Alex Morgan", agent: null, device: null, runId: null, connectionId: null },
  approvedBy: null,
  ...over,
});

describe("instructions' words", () => {
  it("counts against each layer's limit", () => {
    expect(limitText("workspace", "x".repeat(1204))).toEqual({ text: "1,204 of 8,000", over: false });
    expect(limitText("personal", "x".repeat(4001))).toEqual({ text: "4,001 of 4,000", over: true });
    expect(teamFilePath("Marketing")).toBe("/Marketing/AGENTS.md");
    expect(firstLines("# Marketing\n\nA\nB\nC\n")).toBe("# Marketing\n\nA\nB\n…");
    expect(firstLines("One line.\n")).toBe("One line.");
    expect([within("Now"), within("4 min ago")]).toEqual(["just now", "4 min ago"]);
  });

  it("says who made a version and what it did", () => {
    expect(authorLine({ name: "Sam Taylor", agent: null, device: null })).toBe("Sam Taylor");
    expect(authorLine({ name: "Sam Taylor", agent: { id: "codex", name: "Codex" }, device: "Sam’s Mac" })).toBe("Codex for Sam Taylor on Sam’s Mac");
    expect(versionDetail(version({ version: 1 }))).toBe("wrote them");
    expect(versionDetail(version())).toBe("changed them");
    expect(versionDetail(version({ restoredFrom: 1, reason: "Restored version 1." }))).toBe("restored version 1");
    expect(versionDetail(version({ reason: "Plainer answers.", approvedBy: { userId: "u1", name: "Alex Morgan" } }))).toBe("Plainer answers · approved by Alex Morgan");
  });

  it("reads a request's diff", () => {
    expect(diffRows(request().diff)).toEqual([
      { kind: "kept", text: "Write in American English." },
      { kind: "removed", text: "Keep it short." },
      { kind: "added", text: "Keep it short and plain." },
      { kind: "skipped" },
    ]);
    expect(diffCounts(request().diff)).toEqual({ added: 1, removed: 1 });
    expect(diffRows("")).toEqual([]);
  });

  it("titles requests and their outcomes", () => {
    expect(requestTitle(request())).toBe("Change the workspace's instructions");
    expect(requestTitle(request({ scope: "team", team: { id: "t1", name: "Marketing" } }))).toBe("Change Marketing's instructions");
    expect(layerTitle("team", { name: "Marketing" })).toBe("Marketing's instructions");
    expect(askerLine(request())).toBe("Claude Code for Sam Taylor on Sam’s Mac");
    expect(askerLine(request({ asker: { person: { userId: "u2", name: "Sam Taylor" }, agent: null, device: null, runId: null } }))).toBe("Sam Taylor");
    const alex = { userId: "u1", name: "Alex Morgan" };
    expect(outcomeLine(request({ status: "approved", decidedBy: alex, version: 4 }))).toBe("Alex Morgan approved it: now version 4");
    expect(outcomeLine(request({ status: "denied", decidedBy: alex }))).toBe("Alex Morgan declined it");
    expect(outcomeLine(request({ status: "expired" }))).toBe("Nobody answered it in 7 days, so it expired");
    expect(expiresText("2026-12-05T10:00:00.000Z", new Date("2026-11-28T11:00:00.000Z"))).toBe("Expires in 6 days");
    expect(expiresText("2026-11-28T20:00:00.000Z", new Date("2026-11-28T11:00:00.000Z"))).toBe("Expires today");
    expect(expiresText("2026-11-27T20:00:00.000Z", new Date("2026-11-28T11:00:00.000Z"))).toBe("Expired");
  });

  it("puts what waits for the person in Needs you, and the rest under Handled", () => {
    const waiting = request();
    const outcome = request({ id: "r2", kind: "instructions_outcome", status: "approved", handledAt: null });
    const answered = request({ id: "r3", status: "denied", handledAt: "2026-11-28T12:00:00.000Z" });
    const done = request({ id: "r4", kind: "instructions_outcome", status: "expired", doneAt: "2026-11-28T13:00:00.000Z", handledAt: "2026-11-28T13:00:00.000Z" });
    expect([waiting, outcome, answered, done].map(needsYou)).toEqual([true, true, false, false]);
    const rows = instructionsRows([waiting, outcome], [answered, done]);
    expect(rows.needsYou.map((row) => row.key)).toEqual(["instructions:instructions_request:r1", "instructions:instructions_outcome:r2"]);
    expect(rows.handled.map((row) => [row.key, row.at])).toEqual([
      ["instructions:instructions_request:r3", "2026-11-28T12:00:00.000Z"],
      ["instructions:instructions_outcome:r4", "2026-11-28T13:00:00.000Z"],
    ]);
    expect([answered, done, request({ status: "approved" }), request({ status: "expired" })].map(handledLabel)).toEqual(["Declined", "Marked done", "Approved", "Expired"]);
  });
});
