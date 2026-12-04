import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { endTitle, notifiesSystem, RunEndWatcher, toastsHere, type RunEndNotice, type WatchedRun } from "../run-end";
import { RunEndToastView } from "../run-end-toast";
import { AD_PATH, ALEX, run, SAM, storeWithStreams } from "./helpers";

const FIX: WatchedRun = { runId: "run-fix", kind: "fix", title: "Fixing Instagram feed ad 4:5", agentName: "Otterflo", startedBy: ALEX.userId, path: AD_PATH };
const usage = { inputTokens: 10, outputTokens: 5, costCents: 3 };

/** Drives a fix run to its end through the store, as the notices hear it. */
function endThroughStore(end: Record<string, unknown>, type: "run.finished" | "run.failed" = "run.finished") {
  const { store, streams } = storeWithStreams({ "run-fix": run() });
  const watcher = new RunEndWatcher(ALEX.userId);
  watcher.watch([FIX]);
  const notices: Array<RunEndNotice | null> = [];
  store.subscribeChanges((change) => {
    if (change.type === "ended" && watcher.isWatching(change.runId)) notices.push(watcher.ended(change.runId, store.getRun(change.runId)));
  });
  store.watch("run-fix");
  const stream = streams.get("run-fix")!;
  stream.emit("run.started", { run: run() });
  stream.emit(type, { usage, conflicts: [], ...end });
  return notices;
}

describe("when a run the person started ends", () => {
  it("tells them once that Otterflo fixed the file, with the files it changed", () => {
    const notices = endThroughStore({ status: "finished", summary: "Recolored 110 layers.", changedFiles: [AD_PATH] });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      runId: "run-fix",
      outcome: "fixed",
      title: "Otterflo fixed Instagram feed ad 4:5",
      reason: null,
      changedFiles: [AD_PATH],
      path: AD_PATH,
      runTitle: "Fixing Instagram feed ad 4:5",
    });
  });

  it("says when Otterflo couldn't fix it, in the run's own words", () => {
    const [notice] = endThroughStore({ status: "finished", summary: "I can't tell which brand color you meant, so I left the file as it is.", changedFiles: [] });
    expect(notice).toMatchObject({ outcome: "unfixed", title: "Otterflo couldn't fix Instagram feed ad 4:5", reason: "I can't tell which brand color you meant, so I left the file as it is." });
  });

  it("tells nothing for a run it didn't see at work, someone else's, or one the person stopped", () => {
    const watcher = new RunEndWatcher(ALEX.userId);
    const ended = { status: "finished" as const, ended: true, changedFiles: [], summary: null, error: null, stoppedBy: null, run: null };
    // An old chat's replay: never seen at work.
    expect(watcher.ended("run-old", ended)).toBeNull();
    // Sam's run.
    watcher.watch([{ ...FIX, runId: "run-sam", startedBy: SAM.userId }]);
    expect(watcher.isWatching("run-sam")).toBe(false);
    // Stopped by Alex herself.
    watcher.watch([FIX]);
    expect(watcher.ended("run-fix", { ...ended, status: "stopped", stoppedBy: ALEX })).toBeNull();
    // Once told (or skipped), never again.
    watcher.watch([FIX]);
    expect(watcher.isWatching("run-fix")).toBe(false);
  });

  it("finds runs that left the list without their end reaching the tab", () => {
    const watcher = new RunEndWatcher(ALEX.userId);
    watcher.watch([FIX, { ...FIX, runId: "run-2" }]);
    expect(watcher.missing(new Set(["run-2"]))).toEqual(["run-fix"]);
  });

  it("names chats and tasks by what they are", () => {
    expect(endTitle({ kind: "task", title: "Draft launch emails", taskId: "MKT-12", agentName: "Claude Code" }, "finished")).toBe("Claude Code finished MKT-12 Draft launch emails");
    expect(endTitle({ kind: "chat", title: "Summarize Q4 pipeline", agentName: "Otterflo" }, "failed")).toBe("Otterflo couldn't finish Summarize Q4 pipeline");
  });

  it("doesn't toast a chat or task whose page is open, which shows the end in place", () => {
    const chat = { kind: "chat" as const, chatId: "chat-1", taskId: null };
    expect(toastsHere(chat, { chatId: "chat-1", taskId: null })).toBe(false);
    expect(toastsHere(chat, { chatId: "chat-2", taskId: null })).toBe(true);
    expect(toastsHere({ kind: "task", chatId: null, taskId: "MKT-12" }, { chatId: null, taskId: "mkt-12" })).toBe(false);
    expect(toastsHere({ kind: "fix", chatId: null, taskId: null }, { chatId: "chat-1", taskId: null })).toBe(true);
  });

  it("sends a system notification only from the background, and only when the browser already allows it", () => {
    expect(notifiesSystem({ hidden: true, permission: "granted" })).toBe(true);
    expect(notifiesSystem({ hidden: false, permission: "granted" })).toBe(false);
    expect(notifiesSystem({ hidden: true, permission: "default" })).toBe(false);
    expect(notifiesSystem({ hidden: true, permission: null })).toBe(false);
  });
});

describe("the end-of-run toast", () => {
  const [fixed] = endThroughStore({ status: "finished", summary: "Recolored 110 layers.", changedFiles: [AD_PATH] });
  const toast = (waiting: Array<{ name: string }>, notice = fixed!) =>
    renderToStaticMarkup(createElement(RunEndToastView, { notice, waiting, onOpen: () => {}, onKeepAll: () => {}, onRewindAll: () => {} }));

  it("says what happened, with Keep and Rewind for the file that waits, and Open", () => {
    const markup = toast([{ name: "Instagram feed ad 4:5.html" }]);
    expect(markup).toContain("Otterflo fixed Instagram feed ad 4:5");
    expect(markup).toContain("Instagram feed ad 4:5.html waits for your Keep");
    expect(markup).toContain(">Keep<");
    expect(markup).toContain(">Rewind<");
    expect(markup).toContain(">Open<");
  });

  it("offers Keep all and Rewind all when several files wait", () => {
    const markup = toast([{ name: "emails.md" }, { name: "subject lines.md" }]);
    expect(markup).toContain("2 files wait for your Keep");
    expect(markup).toContain("Keep all");
    expect(markup).toContain("Rewind all");
  });

  it("offers Open alone when nothing waits", () => {
    const [unfixed] = endThroughStore({ status: "finished", summary: "I left the file as it is.", changedFiles: [] });
    const markup = toast([], unfixed!);
    expect(markup).toContain("Otterflo couldn&#x27;t fix Instagram feed ad 4:5");
    expect(markup).toContain("I left the file as it is.");
    expect(markup).not.toContain("Keep");
    expect(markup).toContain(">Open<");
  });
});
