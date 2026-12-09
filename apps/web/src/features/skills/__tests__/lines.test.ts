import { describe, expect, it } from "vitest";
import { skillNoteText } from "../note-line";
import { saveAsSkillMessage } from "../save-as-skill";
import { stepSkillName } from "../step-name";

describe("skill lines in chats", () => {
  const skill = { id: "1", title: "Launch email", name: "launch-email", scope: "team" as const, team: { id: "t", name: "Fernway" }, project: null, url: "#" };

  it("says what was saved or improved, in the spec's words", () => {
    expect(skillNoteText({ action: "saved", skill, reason: null })).toEqual({ lead: "Saved a skill", body: "Launch email" });
    expect(skillNoteText({ action: "improved", skill, reason: 'added "check image alt text"' })).toEqual({ lead: "Improved the Launch email skill", body: 'added "check image alt text"' });
    expect(skillNoteText({ action: "saved_for_person", skill, reason: null })).toEqual({ lead: "Saved a skill for you", body: "Launch email" });
  });

  it("names the place in Save as a skill's message", () => {
    expect(saveAsSkillMessage({ label: "Fernway", target: { scope: "team", teamId: "t" } })).toBe("Save what we did here as a skill for Fernway.");
    expect(saveAsSkillMessage({ label: "Private", target: { scope: "personal" } })).toBe("Save what we did here as a skill, just for me (in my Private).");
    expect(saveAsSkillMessage(null)).toBe("Save what we did here as a skill.");
  });

  it("reads the skill a step used from Claude Code's, OpenCode's and use_skill's input", () => {
    expect(stepSkillName({ skill: "launch-email" })).toBe("launch-email");
    expect(stepSkillName({ id: "launch-email" })).toBe("launch-email");
    expect(stepSkillName({})).toBeNull();
    expect(stepSkillName(undefined)).toBeNull();
  });
});
