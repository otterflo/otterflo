import { describe, expect, it } from "vitest";
import { teamReader, type InboxTeamContext } from "../teams";

const context: InboxTeamContext = {
  teams: [
    { id: "mkt", key: "MKT", name: "Marketing" },
    { id: "sales", key: "SAL", name: "Sales" },
  ],
  routineTeams: new Map([["routine-1", "sales"]]),
};

describe("the team folder of what an item comes from", () => {
  const teamOf = teamReader({ ...context, chatTeams: new Map([["chat-1", "mkt"]]) });

  it("a task's by its code, in any case, a chat's by what it is about, a routine's own", () => {
    expect(teamOf({ taskId: "SAL-3" })).toBe("sales");
    expect(teamOf({ taskId: "mkt-3", chatId: "chat-2" })).toBe("mkt");
    expect(teamOf({ chatId: "chat-1" })).toBe("mkt");
    expect(teamOf({ routineId: "routine-1", taskId: "MKT-1" })).toBe("sales");
  });

  it("nothing where the app doesn't know: then it is the person's own", () => {
    expect([teamOf({}), teamOf({ chatId: "chat-2" }), teamOf({ taskId: "ZZZ-1" }), teamOf({ routineId: "gone" })]).toEqual([null, null, null, null]);
    // Before the web knows what any chat is about.
    expect(teamReader(context)({ taskId: null, chatId: "chat-1" })).toBeNull();
  });
});
