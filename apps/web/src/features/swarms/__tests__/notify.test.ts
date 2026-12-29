import { describe, expect, it } from "vitest";
import type { Approval } from "@/features/chats/run-types";
import { desktopNotify, NOTICE_ID, readChange } from "@/features/desktop/bridge";
import { validateInboxSearch } from "@/features/inbox/search";
import { ALEX, INBOX_CARDS, SAM } from "../fixtures";
import { AgentsNoticePlanner, NOTICE_EVERY_MS, needYouTitle, noticeId, readNoticeId, type Viewing } from "../notify";

/* The grouped notification's rules, against a clock the test moves (contracts/agent-swarms.md, "What people see"). */

const [PUSH_14, PUSH_13] = INBOX_CARDS as [Approval, Approval];
const OTHER_LEAD = { runId: "run-lead-2", connectionId: null, agent: { id: "codex", name: "Codex" }, kind: "chat", chatId: "chat-7", taskId: null, title: "Launch emails" };
const ELSEWHERE: Approval = { ...PUSH_13, id: "ap-other-tree", runId: "run-MKT-4", lead: OTHER_LEAD, run: { kind: "task", chatId: null, taskId: "MKT-4", agent: { id: "codex", name: "Codex" } } };
const LATER_13: Approval = { ...PUSH_13, id: "ap-push-3", title: "Push 1 commit to otterflo/DEV-13-pricing-table-component" };

const T0 = Date.parse("2026-12-06T10:00:00.000Z");
const away: Viewing = null;
const me = (viewing: Viewing = away) => ({ userId: ALEX.userId, viewing });

describe("the grouped notification", () => {
  it("says nothing of the cards that were waiting when the page loaded", () => {
    const planner = new AgentsNoticePlanner("ws-acme");
    planner.seed([PUSH_14], ALEX.userId);
    expect(planner.plan([PUSH_14], me(), T0)).toEqual({ notices: [], nextAt: null });
  });

  it("tells of one agent by name, and opens its lead's group", () => {
    const planner = new AgentsNoticePlanner("ws-acme");
    planner.seed([], ALEX.userId);
    const { notices } = planner.plan([PUSH_14], me(), T0);
    expect(notices).toEqual([
      { id: "agents:ws-acme:run-lead", tree: "run-lead", title: "Claude Code on DEV-14 needs you", body: "Push 2 commits to otterflo/DEV-14-plan-comparison-copy", cards: ["ap-push-1"] },
    ]);
    expect(readNoticeId(notices[0]!.id)).toEqual({ workspaceId: "ws-acme", tree: "run-lead" });
    // The same card asks nothing new.
    expect(planner.plan([PUSH_14], me(), T0 + 60_000).notices).toEqual([]);
  });

  it("says nothing of a group or a card the Inbox has open", () => {
    for (const item of ["agents:run-lead", "approval:ap-push-1"]) {
      const planner = new AgentsNoticePlanner("ws-acme");
      planner.seed([], ALEX.userId);
      expect(planner.plan([PUSH_14], me({ chatId: null, taskId: null, item }), T0).notices).toEqual([]);
    }
    const planner = new AgentsNoticePlanner("ws-acme");
    planner.seed([], ALEX.userId);
    expect(planner.plan([PUSH_14], me({ chatId: null, taskId: null, item: "approval:another" }), T0).notices).toHaveLength(1);
  });

  it("goes out at most once per tree every 30 seconds, then tells of every agent waiting", () => {
    const planner = new AgentsNoticePlanner("ws-acme");
    planner.seed([], ALEX.userId);
    expect(planner.plan([PUSH_14], me(), T0).notices).toHaveLength(1);
    // Ten seconds on, another agent of the same lead asks: it waits for the tree's 30 seconds.
    const held = planner.plan([PUSH_14, PUSH_13], me(), T0 + 10_000);
    expect(held).toEqual({ notices: [], nextAt: T0 + NOTICE_EVERY_MS });
    // Another lead's agent isn't held by it.
    const other = planner.plan([PUSH_14, PUSH_13, ELSEWHERE], me(), T0 + 12_000);
    expect(other.notices.map((notice) => [notice.tree, notice.title])).toEqual([["run-lead-2", "Codex on MKT-4 needs you"]]);
    expect(other.nextAt).toBe(T0 + NOTICE_EVERY_MS);
    // At 30 seconds the held tree goes out once, grouped.
    const due = planner.plan([PUSH_14, PUSH_13, ELSEWHERE], me(), T0 + NOTICE_EVERY_MS);
    expect(due.notices).toEqual([
      {
        id: "agents:ws-acme:run-lead",
        tree: "run-lead",
        title: "2 subagents Claude Code started need you",
        body: "Push 2 commits to otterflo/DEV-14-plan-comparison-copy · Push 3 commits to otterflo/DEV-13-pricing-table-component",
        cards: ["ap-push-1", "ap-push-2"],
      },
    ]);
    expect(due.nextAt).toBeNull();
    // A new card right after waits again; one answered meanwhile is forgotten.
    expect(planner.plan([PUSH_13, LATER_13], me(), T0 + NOTICE_EVERY_MS + 1_000)).toEqual({ notices: [], nextAt: T0 + 2 * NOTICE_EVERY_MS });
    expect(planner.plan([PUSH_13, LATER_13], me(), T0 + 2 * NOTICE_EVERY_MS).notices.map((notice) => notice.title)).toEqual(["OpenCode on DEV-13 needs you"]);
  });

  it("never goes out while the person looks at that chat or task, and doesn't come back for what they saw", () => {
    const planner = new AgentsNoticePlanner("ws-acme");
    planner.seed([], ALEX.userId);
    // The lead's own task on screen.
    expect(planner.plan([PUSH_14], me({ chatId: null, taskId: "dev-12" }), T0).notices).toEqual([]);
    expect(planner.plan([PUSH_14], me(), T0 + 1_000).notices).toEqual([]);
    // The asking agent's own task on screen.
    expect(planner.plan([PUSH_14, PUSH_13], me({ chatId: null, taskId: "DEV-13" }), T0 + 2_000).notices).toEqual([]);
    // A chat lead's chat on screen.
    expect(planner.plan([ELSEWHERE], me({ chatId: "chat-7", taskId: null }), T0 + 3_000).notices).toEqual([]);
    // Something else on screen, or the window in the background: it goes out.
    const fresh = new AgentsNoticePlanner("ws-acme");
    fresh.seed([], ALEX.userId);
    expect(fresh.plan([ELSEWHERE], me({ chatId: "chat-1", taskId: null }), T0).notices).toHaveLength(1);
  });

  it("tells only of cards for this person, from agents a lead started", () => {
    const planner = new AgentsNoticePlanner("ws-acme");
    planner.seed([], ALEX.userId);
    const forSam: Approval = { ...PUSH_14, id: "ap-sam", requestedFor: SAM };
    const plain = INBOX_CARDS[3]!;
    const answered: Approval = { ...PUSH_13, status: "allowed" };
    expect(planner.plan([forSam, plain, answered], me(), T0).notices).toEqual([]);
  });

  it("words several agents, and names notifications only as the app takes them", () => {
    expect(needYouTitle(2, "Claude Code")).toBe("2 subagents Claude Code started need you");
    expect(needYouTitle(1, "")).toBe("1 subagent an agent started needs you");
    expect(noticeId("ws acme", "connection:c1")).toBe("agents:ws-acme:connection:c1");
    expect(NOTICE_ID.test(noticeId("ws-acme", "run-lead"))).toBe(true);
    expect(readNoticeId("agents:ws-acme:connection:c1")).toEqual({ workspaceId: "ws-acme", tree: "connection:c1" });
    expect(readNoticeId("run-end:abc")).toBeNull();
  });
});

describe("the app's side of it", () => {
  it("reads a clicked notification, and only a well-formed one", () => {
    expect(readChange({ what: "notification", id: "agents:ws-acme:run-lead" })).toEqual({ what: "notification", id: "agents:ws-acme:run-lead" });
    expect(readChange({ what: "notification", id: "agents:ws/../x" })).toBeNull();
    expect(readChange({ what: "notification" })).toBeNull();
  });

  it("uses the app's notify only when the app has one", () => {
    expect(desktopNotify(null)).toBeNull();
    const calls: unknown[] = [];
    const bridge = { notify: async (notice: unknown) => void calls.push(notice) } as unknown as Parameters<typeof desktopNotify>[0];
    void desktopNotify(bridge)!({ id: "agents:ws:run", title: "2 subagents Claude Code started need you", body: "Push" });
    expect(calls).toEqual([{ id: "agents:ws:run", title: "2 subagents Claude Code started need you", body: "Push" }]);
    expect(desktopNotify({} as Parameters<typeof desktopNotify>[0])).toBeNull();
  });

  it("opens the lead's group from the Inbox's address", () => {
    expect(validateInboxSearch({ lead: "run-lead" })).toMatchObject({ lead: "run-lead" });
    expect(validateInboxSearch({ lead: "connection:c-1" })).toMatchObject({ lead: "connection:c-1" });
    expect(validateInboxSearch({ lead: "<script>" }).lead).toBeUndefined();
  });
});
