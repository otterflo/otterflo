import { describe, expect, it } from "vitest";
import { inboxItemTeam, JUST_YOU, matchesTeam, type InboxTeamContext } from "../teams";
import type { InboxItem } from "../use-inbox";

const context: InboxTeamContext = {
  teams: [
    { id: "mkt", key: "MKT", name: "Marketing" },
    { id: "sales", key: "SAL", name: "Sales" },
  ],
  routineTeams: new Map([["routine-1", "sales"]]),
};

const review = (review: Record<string, unknown>) => ({ kind: "review", key: "r", at: "", review: { taskId: null, chatId: null, path: null, routine: null, ...review } }) as unknown as InboxItem;
const approval = (run: Record<string, unknown> | undefined) => ({ kind: "approval", key: "a", at: "", approval: { run } }) as unknown as InboxItem;
const access = { kind: "access_request", key: "x", at: "" } as unknown as InboxItem;

describe("the Inbox's teamspaces", () => {
  it("reads an item's teamspace from its task, its routine or its file's team folder", () => {
    expect(inboxItemTeam(review({ taskId: "MKT-12" }), context)).toBe("mkt");
    expect(inboxItemTeam(approval({ taskId: "sal-3", chatId: null }), context)).toBe("sales");
    expect(inboxItemTeam(review({ routine: { id: "routine-1" } }), context)).toBe("sales");
    expect(inboxItemTeam(review({ path: "/Marketing/ads/feed.png" }), context)).toBe("mkt");
  });

  it("calls a chat's card and a request to join a chat the person's own", () => {
    expect(inboxItemTeam(approval({ taskId: null, chatId: "c1" }), context)).toBeNull();
    expect(inboxItemTeam(approval(undefined), context)).toBeNull();
    expect(inboxItemTeam(access, context)).toBeNull();
    expect(inboxItemTeam(review({ taskId: "ZZZ-1" }), context)).toBeNull();
  });

  it("filters by a teamspace, by Just you, or not at all", () => {
    const item = review({ taskId: "MKT-1" });
    expect(matchesTeam(item, undefined, context)).toBe(true);
    expect(matchesTeam(item, "mkt", context)).toBe(true);
    expect(matchesTeam(item, "sales", context)).toBe(false);
    expect(matchesTeam(item, JUST_YOU, context)).toBe(false);
    expect(matchesTeam(access, JUST_YOU, context)).toBe(true);
  });
});
