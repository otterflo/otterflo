import { describe, expect, it } from "vitest";
import { applyRunEvent as applyChatEvent, emptyRunState } from "@/features/chats/run-state";
import { parseRunEvent } from "@/features/chats/run-types";
import { applyRunEvent as applyTaskEvent, emptyRunView, RUN_EVENT_TYPES } from "@/features/tasks/run-events";
import { parseRunNotice } from "../run-notice";

const notConnected = {
  kind: "repos",
  reason: "github_not_connected",
  text: "No repo checkouts in this run: GitHub isn't connected to this workspace.",
  link: "plugins_github",
};

describe("a run's notice (`run.notice`)", () => {
  it("reads the API's notice about repo checkouts", () => {
    expect(parseRunNotice(notConnected)).toEqual(notConnected);
    // No link: nowhere in the app fixes it.
    expect(parseRunNotice({ ...notConnected, reason: "git_proxy_no_public_address", link: null })).toEqual({ ...notConnected, reason: "git_proxy_no_public_address", link: null });
    // A link it doesn't know is no link.
    expect(parseRunNotice({ ...notConnected, link: "settings" })?.link).toBeNull();
  });

  it("ignores what the contract doesn't describe", () => {
    expect(parseRunNotice(null)).toBeNull();
    expect(parseRunNotice([notConnected])).toBeNull();
    expect(parseRunNotice({ ...notConnected, kind: "budget" })).toBeNull();
    expect(parseRunNotice({ ...notConnected, reason: "something_new" })).toBeNull();
    expect(parseRunNotice({ ...notConnected, text: "  " })).toBeNull();
    expect(parseRunNotice({ ...notConnected, text: 12 })).toBeNull();
  });

  it("is one line in a chat's run: the last notice says it", () => {
    const first = parseRunEvent("run.notice", { seq: 2, ...notConnected });
    expect(first).toEqual({ type: "run.notice", seq: 2, notice: notConnected });
    expect(parseRunEvent("run.notice", { seq: 3, kind: "other" })).toBeNull();
    const removed = { ...notConnected, reason: "repos_removed", text: "No repo checkouts in this run: acme/app isn't shared with the GitHub App any more." };
    const second = parseRunEvent("run.notice", { seq: 4, ...removed });
    const state = applyChatEvent(applyChatEvent(emptyRunState("run-1"), first!), second!);
    expect(state.notice).toEqual(removed);
    // It adds no block: the run view shows it before the work.
    expect(state.blocks).toEqual([]);
  });

  it("is one line in a task's run card, and the card listens for it", () => {
    expect(RUN_EVENT_TYPES).toContain("run.notice");
    const view = applyTaskEvent(emptyRunView, "run.notice", { seq: 1, ...notConnected });
    expect(view.notice).toEqual(notConnected);
    expect(view.lastSeq).toBe(1);
    // Data it can't read changes nothing but the sequence.
    expect(applyTaskEvent(view, "run.notice", { seq: 2, kind: "repos", reason: "nope", text: "x" }).notice).toEqual(notConnected);
  });
});
