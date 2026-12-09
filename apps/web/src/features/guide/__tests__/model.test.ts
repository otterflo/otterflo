import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import type { InstructionsRequest } from "@/features/instructions/types";
import { editedLine, guideSuggestions, guideTeams, newTeamNotes, savedTeamNotes, suggestionAdds, suggestionQuote, suggestionTitle, teamNotesBody } from "../model";

/*
 * The Guide (3R5Y-0): which teamspaces show, what a suggestion's banner says, who edited a part
 * last, and a teamspace's AGENTS.md as its card shows it and saves it.
 */

const team = (over: Partial<Team>): Team => ({
  id: "t",
  name: "Fernway",
  key: "FER",
  color: "orange" as Team["color"],
  icon: "megaphone",
  rootId: "r",
  isGeneral: false,
  memberCount: 3,
  isMember: true,
  ...over,
});

const request = (over: Partial<InstructionsRequest>): InstructionsRequest => ({
  id: "q1",
  kind: "instructions_request",
  scope: "team",
  team: { id: "t", name: "Fernway" },
  diff: "  # Fernway\n+ - Launch emails go out on **Thursdays** at 9 AM.",
  reason: "Sam said so in the launch chat.",
  asker: { person: { userId: "u1", name: "Alex Morgan" }, agent: { id: "otterflo", name: "Otterflo" }, device: null, runId: null },
  status: "pending",
  decidedBy: null,
  message: null,
  version: null,
  createdAt: "2026-12-08T09:00:00.000Z",
  expiresAt: "2026-12-15T09:00:00.000Z",
  handledAt: null,
  doneAt: null,
  ...over,
});

describe("the Guide's teamspaces", () => {
  it("shows the ones the person is in, General first, in the API's order after it", () => {
    const shown = guideTeams([
      team({ id: "a", name: "Fernway" }),
      team({ id: "b", name: "Coppervale", isMember: false }),
      team({ id: "c", name: "Studio" }),
      team({ id: "g", name: "General", isGeneral: true }),
    ]);
    expect(shown.map((one) => one.name)).toEqual(["General", "Fernway", "Studio"]);
  });
});

describe("a suggestion's banner", () => {
  it("lists only requests that wait for the person, newest first", () => {
    const shown = guideSuggestions([
      request({ id: "old", createdAt: "2026-12-07T09:00:00.000Z" }),
      request({ id: "new" }),
      request({ id: "done", status: "approved" }),
      request({ id: "outcome", kind: "instructions_outcome" }),
    ]);
    expect(shown.map((one) => one.id)).toEqual(["new", "old"]);
  });

  it("says who suggests what, and where", () => {
    expect(suggestionTitle(request({}))).toBe("Otterflo suggests adding to Fernway");
    expect(suggestionTitle(request({ scope: "workspace", team: null, asker: { ...request({}).asker, agent: null }, diff: "- Old line\n+ New line" }))).toBe(
      "Alex Morgan suggests a change to How we work",
    );
  });

  it("quotes the lines it adds as words, and the reason when it adds none", () => {
    expect(suggestionAdds(request({}).diff)).toBe(true);
    expect(suggestionQuote(request({}))).toBe("Launch emails go out on Thursdays at 9 AM.");
    expect(suggestionQuote(request({ diff: "- Drop this line" }))).toBe("Sam said so in the launch chat.");
    expect(suggestionQuote(request({ diff: `+ ${"word ".repeat(60)}` }), 40)).toHaveLength(40);
  });
});

describe("who edited a part last", () => {
  const now = new Date("2026-12-08T12:00:00.000Z");
  it("names them and when, after who it is for", () => {
    const author = { name: "Sam Taylor", agent: null, device: null };
    expect(editedLine("For everyone", author, "2026-12-08T11:30:00.000Z", now)).toBe("For everyone · Sam Taylor edited 30 min ago");
    expect(editedLine("For everyone", { ...author, agent: { id: "claude-code", name: "Claude Code" } }, "2026-12-08T11:30:00.000Z", now)).toBe(
      "For everyone · Claude Code for Sam Taylor edited 30 min ago",
    );
  });

  it("says only who it is for before anyone wrote any", () => {
    expect(editedLine("For everyone", null, null, now)).toBe("For everyone");
  });
});

describe("a teamspace's notes", () => {
  it("leave out a first heading that only repeats the teamspace's name", () => {
    expect(teamNotesBody("# Fernway\n\nPlainspoken and outdoorsy.", "Fernway")).toBe("Plainspoken and outdoorsy.");
    expect(teamNotesBody("# Voice\n\nPlainspoken.", "Fernway")).toBe("# Voice\n\nPlainspoken.");
    expect(teamNotesBody("\n\n", "Fernway")).toBe("");
  });

  it("keep that heading when the card saves them, and get one when they are new", () => {
    expect(savedTeamNotes("# Fernway\n\nOld.", "Fernway", "New words.")).toBe("# Fernway\n\nNew words.\n");
    expect(savedTeamNotes("Old.", "Fernway", "New words.")).toBe("New words.\n");
    expect(newTeamNotes("Fernway", "  Forest green.  ")).toBe("# Fernway\n\nForest green.\n");
  });
});
