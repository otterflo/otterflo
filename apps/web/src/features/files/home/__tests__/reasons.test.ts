import { describe, expect, it } from "vitest";
import { workingWord } from "@/features/chats/working-words";
import type { HomeRun } from "../api";
import type { HomeActor, HomeFile, HomeRow } from "../group";
import { actorName, agoText, forWhom, othersText, reasonText, rowAction, runStateView, sinceText, whenText, whereText } from "../reasons";

// Local times, as people read them.
const NOW = new Date(2026, 11, 6, 15, 0);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };

describe("reasonText", () => {
  const context = { since: ago(24 * 60), now: NOW };

  it("says why each card is in Jump back in", () => {
    expect(reasonText({ reason: "edited", at: ago(120), by: null }, context)).toBe("You edited 2h ago");
    expect(reasonText({ reason: "commented", at: ago(30), by: SAM }, context)).toBe("Sam Taylor commented");
    expect(reasonText({ reason: "shared", at: ago(300), by: { name: "Casey Foster" } }, context)).toBe("Shared with you");
    expect(reasonText({ reason: "recent", at: ago(180), by: SAM }, context)).toBe("Sam Taylor edited 3h ago");
    expect(reasonText({ reason: "recent", at: ago(5), by: { ...SAM, agent: CLAUDE } }, context)).toBe("Claude Code edited 5 min ago");
  });

  it("says an agent changed it while the person was away only when that came after their last visit", () => {
    const card = { reason: "agent_changed" as const, at: ago(60), by: { ...SAM, agent: CLAUDE } };
    expect(reasonText(card, context)).toBe("Claude Code changed it while you were away");
    expect(reasonText(card, { since: ago(10), now: NOW })).toBe("Claude Code changed it");
    expect(reasonText(card, { since: null, now: NOW })).toBe("Claude Code changed it");
  });
});

describe("times", () => {
  it("says how long ago in a sentence", () => {
    expect(agoText(ago(0.5), NOW)).toBe("just now");
    expect(agoText(ago(12), NOW)).toBe("12 min ago");
    expect(agoText(ago(180), NOW)).toBe("3h ago");
    expect(agoText(new Date(2026, 11, 5, 18, 40).toISOString(), NOW)).toBe("yesterday");
    expect(agoText(new Date(2026, 11, 2, 9, 0).toISOString(), NOW)).toBe("on Wednesday");
    expect(agoText(new Date(2026, 10, 3, 9, 0).toISOString(), NOW)).toBe("on Nov 3");
  });

  it("fits a row's time in its column", () => {
    expect(whenText(ago(0.5), NOW)).toBe("now");
    expect(whenText(ago(12), NOW)).toBe("12 min");
    expect(whenText(ago(61), NOW)).toBe("1 h");
    expect(whenText(new Date(2026, 11, 5, 18, 40).toISOString(), NOW)).toBe("Yesterday");
    expect(whenText(new Date(2026, 11, 2, 9, 0).toISOString(), NOW)).toBe("Wed");
    expect(whenText(new Date(2026, 10, 3, 9, 0).toISOString(), NOW)).toBe("Nov 3");
  });

  it("says when the previous visit ended, or the last 7 days without one", () => {
    expect(sinceText(null, NOW)).toBe("Last 7 days");
    expect(sinceText(new Date(2026, 11, 5, 18, 40).toISOString(), NOW)).toBe("Yesterday, 6:40 PM");
    expect(sinceText(new Date(2026, 11, 6, 9, 5).toISOString(), NOW)).toBe("Today, 9:05 AM");
    expect(sinceText(new Date(2026, 11, 2, 9, 0).toISOString(), NOW)).toBe("Wednesday, 9:00 AM");
    expect(sinceText(new Date(2026, 10, 3, 9, 0).toISOString(), NOW)).toBe("Nov 3");
  });
});

describe("rows in words", () => {
  const file = (name: string, mediaType: string | null = "text/markdown"): HomeFile => ({ nodeId: name, name, title: name, path: `/Marketing/${name}`, rootId: "r", mediaType, kind: "file", gone: false });
  const run = (state: HomeRun["state"], person = SAM): HomeRun => ({ id: "run-1", status: "finished", state, agent: CLAUDE, person, chatId: null, taskId: null, finishedAt: null });
  const row = (patch: Partial<HomeRow>): Pick<HomeRow, "verb" | "files" | "run" | "others" | "comment"> => ({ verb: "edited", files: [file("plan.md")], run: null, others: [], comment: null, ...patch });

  it("names who did it: an agent with whom it worked for, a person, or you", () => {
    const agent: HomeActor = { kind: "agent", agent: CLAUDE, userId: "u-me", name: "Alex Morgan" };
    expect(actorName(agent, "u-me")).toBe("Claude Code");
    expect(forWhom(agent, "u-me")).toBe("for you");
    expect(forWhom({ ...agent, userId: "u-jordan", name: "Jordan Carter" }, "u-me")).toBe("for Jordan");
    expect(actorName({ kind: "person", ...SAM }, "u-me")).toBe("Sam Taylor");
    expect(forWhom({ kind: "person", ...SAM }, "u-me")).toBeNull();
    expect(othersText([{ kind: "person", ...SAM }])).toBe("and Sam Taylor");
    expect(othersText([{ kind: "person", ...SAM }, { kind: "person", userId: "u-dana", name: "Dana Brooks" }])).toBe("and 2 others");
  });

  it("says what happened", () => {
    expect(rowAction(row({ verb: "changed", files: [file("a.md"), file("b.csv")] }))).toBe("changed 2 files");
    const inFolder = (name: string): HomeFile => ({ ...file(name), path: `/Hearth/Holiday drop/${name}` });
    expect(rowAction(row({ verb: "changed", files: [inFolder("a.md"), inFolder("b.md")] }))).toBe("changed 2 files in Holiday drop");
    expect(rowAction(row({ verb: "changed" }))).toBe("changed");
    expect(rowAction(row({ verb: "changed", files: [file("a.md"), file("b.md")], run: run("working") }))).toBe("is changing 2 files");
    expect(rowAction(row({ verb: "added", files: [file("1.png", "image/png"), file("2.png", "image/png"), file("3.png", "image/png")] }))).toBe("added 3 photos");
    expect(rowAction(row({ verb: "added", files: [file("1.png", "image/png"), file("notes.md")] }))).toBe("added 2 files");
    expect(rowAction(row({ verb: "added" }))).toBe("added");
    expect(rowAction(row({ verb: "commented", comment: { body: "Yes", count: 1 } }))).toBe("commented on");
    expect(rowAction(row({ verb: "commented", comment: { body: "Yes", count: 3 } }))).toBe("left 3 comments on");
  });

  it("says a run at work in its otter word, which screen readers hear as Working", () => {
    const word = workingWord("run-1");
    expect(word).not.toBe("Working");
    expect(runStateView(run("working"), "u-me")).toEqual({ kind: "working", text: word, spoken: "Working" });
    // The run's own word, the same for everyone reading.
    expect(runStateView({ ...run("working"), id: "run-2" }, "u-me")).toEqual({ kind: "working", text: workingWord("run-2"), spoken: "Working" });
    expect(runStateView(run("working", { userId: "u-me", name: "Alex Morgan" }), "u-me")).toEqual({ kind: "working", text: word, spoken: "Working" });
  });

  it("says where a run stands for the person reading", () => {
    expect(runStateView(null, "u-me")).toBeNull();
    expect(runStateView(run(null), "u-me")).toBeNull();
    expect(runStateView(run("waiting"), "u-me")).toEqual({ kind: "waiting", text: "Waiting for Sam", working: true });
    expect(runStateView(run("waiting", { userId: "u-me", name: "Alex Morgan" }), "u-me")).toEqual({ kind: "waiting", text: "Waiting for you", working: true });
    // Review is the reader's own to do; someone else's waits for them.
    expect(runStateView(run("open", { userId: "u-me", name: "Alex Morgan" }), "u-me")).toEqual({ kind: "review" });
    expect(runStateView(run("open"), "u-me")).toEqual({ kind: "waiting", text: "Waiting for Sam", working: false });
    expect(runStateView(run("kept"), "u-me")).toEqual({ kind: "done", text: "Kept by Sam" });
    expect(runStateView(run("rewound", { userId: "u-me", name: "Alex Morgan" }), "u-me")).toEqual({ kind: "done", text: "You rewound" });
    expect(runStateView(run("reviewed"), "u-me")).toEqual({ kind: "done", text: "Reviewed by Sam" });
  });

  it("offers Review only while something of the run still waits, as To review has it", () => {
    const mine = run("open", { userId: "u-me", name: "Alex Morgan" });
    // Kept or rewound here (or changed since): the API's open review has nothing left to open.
    expect(runStateView(mine, "u-me", () => false)).toEqual({ kind: "done", text: "You reviewed" });
    expect(runStateView(mine, "u-me", () => true)).toEqual({ kind: "review" });
    // Not known yet (the tree or the file reviews still loading): the API's word stands.
    expect(runStateView(mine, "u-me", () => null)).toEqual({ kind: "review" });
    expect(runStateView(mine, "u-me", null)).toEqual({ kind: "review" });
    // Someone else's run waits for them, whatever this device knows.
    expect(runStateView(run("open"), "u-me", () => false)).toEqual({ kind: "waiting", text: "Waiting for Sam", working: false });
    expect(runStateView(run("kept", { userId: "u-me", name: "Alex Morgan" }), "u-me", () => true)).toEqual({ kind: "done", text: "You kept" });
  });

  it("says where a file is: its team folder, then its folder", () => {
    expect(whereText("/Marketing/Spring launch/brief.md", "Marketing")).toBe("Marketing › Spring launch");
    expect(whereText("/Marketing/plan.md", "Marketing")).toBe("Marketing");
    expect(whereText("/Private/notes.md", null)).toBe("Private");
  });
});
