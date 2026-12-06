import { describe, expect, it } from "vitest";
import { starterRoutine, startersFor } from "../starters";

describe("starter routines from a plugin's triggers (Q4)", () => {
  it("offers a mailbox's starters for the events it sends, GitHub's, and none without triggers", () => {
    expect(startersFor({ kind: "account", triggers: [{ event: "email.received" }, { event: "email.reply" }] }).map((starter) => starter.id)).toEqual([
      "mail-draft-replies",
      "mail-sort",
      "mail-follow-up",
    ]);
    expect(startersFor({ kind: "account", triggers: [{ event: "email.received" }] }).map((starter) => starter.id)).toEqual(["mail-draft-replies", "mail-sort"]);
    // A mailbox on this server's own client sends no events.
    expect(startersFor({ kind: "account", triggers: [] })).toEqual([]);
    expect(startersFor({ kind: "github" }).map((starter) => starter.trigger)).toEqual([
      { kind: "github", on: ["pull_request.comment"] },
      { kind: "github", on: ["check.failed"] },
    ]);
    expect(startersFor({ kind: "database" })).toEqual([]);
  });

  it("makes the routine in the team folder picked, on the account, as a chat", () => {
    const [draft] = startersFor({ kind: "account", triggers: [{ event: "email.received" }] });
    expect(starterRoutine(draft!, { teamId: "t-support", accountId: "acc-hello" })).toEqual({
      name: "Draft a reply to each new email",
      folder: { teamId: "t-support" },
      instruction: draft!.instruction,
      action: { kind: "chat" },
      triggers: [{ kind: "plugin", accountId: "acc-hello", event: "email.received", conditions: [] }],
    });
    const [comments] = startersFor({ kind: "github" });
    expect(starterRoutine(comments!, { teamId: "t-dev" }).triggers).toEqual([{ kind: "github", on: ["pull_request.comment"] }]);
  });
});
