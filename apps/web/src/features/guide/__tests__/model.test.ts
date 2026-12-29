import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import type { InstructionsRequest } from "@/features/instructions/types";
import { guideSuggestions, newTeamNotes, notesLabel, savedTeamNotes, skillDay, skillsNewestFirst, skillWho, suggestionAdds, suggestionQuote, suggestionTitle, teamNotesBody, teamNotesShown } from "../model";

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

  it("keep every line's number while they are read, so a mark beside a line stands beside that line", () => {
    expect(teamNotesShown("# Fernway\n\nPlainspoken.", "Fernway").split("\n")).toEqual(["", "", "Plainspoken."]);
    expect(teamNotesShown("# Voice\n\nPlainspoken.", "Fernway")).toBe("# Voice\n\nPlainspoken.");
  });

  it("are counted with what agents remember there, and none are nothing to say", () => {
    expect(notesLabel(true, 4)).toBe("5 notes");
    expect(notesLabel(true, 0)).toBe("1 note");
    expect(notesLabel(false, 1)).toBe("1 note");
    expect(notesLabel(false, 0)).toBeNull();
  });
});

describe("a skill's row", () => {
  const by = (over: object) => ({ userId: "u1", name: "Blake Parker", agent: null, ...over });

  it("says whom it is from in a word", () => {
    expect(skillWho({ kind: "person", by: by({}), importedFrom: null })).toBe("Blake");
    expect(skillWho({ kind: "agent", by: by({ agent: { id: "claude-code", name: "Claude Code" } }), importedFrom: null })).toBe("Claude Code for Blake");
    expect(skillWho({ kind: "import", by: by({}), importedFrom: { kind: "github", repo: "acme/skills" } as never })).toBe("GitHub");
    expect(skillWho({ kind: "import", by: by({}), importedFrom: { kind: "catalog" } as never })).toBe("Otterflo");
  });

  it("is from the day it changed last, the newest first", () => {
    const at = (updatedAt: string) => ({ updatedAt });
    expect(skillDay(at(new Date(2026, 11, 3, 23, 30).toISOString()))).toBe("2026-12-03");
    expect(skillsNewestFirst([at("2026-12-03T09:00:00.000Z"), at("2026-12-08T09:00:00.000Z")]).map((skill) => skill.updatedAt)).toEqual(["2026-12-08T09:00:00.000Z", "2026-12-03T09:00:00.000Z"]);
  });
});
