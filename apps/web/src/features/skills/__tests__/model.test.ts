import { describe, expect, it } from "vitest";
import {
  listed,
  allSkills,
  authorName,
  descriptionHint,
  lastUsed,
  skillFile,
  skillFolderPath,
  skillForStep,
  skillName,
  skillsFor,
  skillWhere,
  sourceLine,
  sourceWord,
  stateChip,
  theSkill,
  uniqueSkillName,
  usageLine,
  whenLine,
} from "../model";
import type { Skill, SkillPart } from "../types";

/*
 * Skills' words and rules (contracts/skills.md, "Names", "UI contract"): the name Otterflo makes
 * from a title, the rows' usage and source, the state chip, and the SKILL.md a new skill becomes.
 */

const NOW = new Date("2026-12-08T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const DAY = 86_400_000;

const skill = (over: Partial<Skill> = {}): Skill => ({
  id: "1b77e9f2-0000-4000-8000-000000000001",
  title: "Launch email",
  name: "launch-email",
  description: "Use this when writing a launch email for Fernway.",
  scope: "team",
  team: { id: "fern", name: "Fernway" },
  project: null,
  path: "/Fernway/Skills/Launch email",
  state: "on",
  listed: true,
  files: [],
  droppedKeys: [],
  source: { kind: "person", by: { userId: "u_sam", name: "Sam Taylor", agent: null }, importedFrom: null, at: "2026-12-01T10:00:00Z" },
  scan: { status: "passed", findings: [], at: "2026-12-01T10:00:00Z" },
  usedTimes: 12,
  lastUsedAt: ago(2 * DAY),
  version: 4,
  updatedAt: "2026-12-07T09:30:00Z",
  updatedBy: null,
  url: "#",
  canEdit: true,
  problem: null,
  ...over,
});

describe("theSkill", () => {
  it("names a skill in a sentence, without saying skill twice", () => {
    expect(theSkill("Launch email")).toBe("the Launch email skill");
    expect(theSkill("Untitled skill")).toBe("the Untitled skill");
    expect(theSkill(" Brand Skills ")).toBe("the Brand Skills");
    expect(theSkill("Skillshare post")).toBe("the Skillshare post skill");
  });
});

describe("skillName", () => {
  it("makes the contract's examples", () => {
    expect(skillName("Launch email")).toBe("launch-email");
    expect(skillName("Hearth & Co. holiday email")).toBe("hearth-co-holiday-email");
    expect(skillName("Q1 planning")).toBe("q1-planning");
  });

  it("drops accents, folds runs of anything else, and trims hyphens", () => {
    expect(skillName("Café menu — weekly")).toBe("cafe-menu-weekly");
    expect(skillName("  --Launch!!  email-- ")).toBe("launch-email");
  });

  it("is `skill` when nothing is left", () => {
    expect(skillName("")).toBe("skill");
    expect(skillName("!!! ???")).toBe("skill");
  });

  it("cuts long titles to 64 at a hyphen", () => {
    const name = skillName("A very long title about the launch email that goes on and on for far too many words");
    expect(name.length).toBeLessThanOrEqual(64);
    expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(name.endsWith("-")).toBe(false);
  });

  it("never gives a name Claude Code keeps for itself", () => {
    expect(skillName("Synced")).toBe("skill-synced");
    expect(skillName("Anthropic skills helper").startsWith("anthropic-skills")).toBe(false);
  });

  it("adds -2, -3 when the name is taken", () => {
    expect(uniqueSkillName("launch-email", [])).toBe("launch-email");
    expect(uniqueSkillName("launch-email", ["launch-email"])).toBe("launch-email-2");
    expect(uniqueSkillName("launch-email", ["launch-email", "launch-email-2"])).toBe("launch-email-3");
  });
});

describe("rows", () => {
  it("says how often and how lately a skill was used", () => {
    expect(usageLine(skill(), NOW)).toBe("Used 12 times · last 2d ago");
    expect(usageLine(skill({ usedTimes: 1, lastUsedAt: ago(3 * 3_600_000) }), NOW)).toBe("Used once · last 3h ago");
    expect(usageLine(skill({ usedTimes: 0, lastUsedAt: null }), NOW)).toBe("Not used yet");
  });

  it("says times short", () => {
    expect(lastUsed(ago(30_000), NOW)).toBe("just now");
    expect(lastUsed(ago(5 * 60_000), NOW)).toBe("5m ago");
    expect(lastUsed(ago(8 * DAY), NOW)).toBe("1w ago");
  });

  it("names where a skill lives", () => {
    expect(skillWhere(skill(), "Acme Studio")).toBe("Fernway");
    expect(skillWhere(skill({ scope: "personal", team: null }), "Acme Studio")).toBe("Just for you");
    expect(skillWhere(skill({ scope: "workspace", team: null }), "Acme Studio")).toBe("Acme Studio");
    expect(skillWhere(skill({ scope: "project", team: { id: "h", name: "Hearth & Co." }, project: { id: "p", name: "Holiday drop" } }), "Acme Studio")).toBe("Hearth & Co. · Holiday drop");
  });

  it("shows the source as a small word", () => {
    expect(sourceWord(skill().source)).toBe("Sam Taylor");
    expect(sourceWord({ kind: "agent", by: { userId: "u_alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } }, importedFrom: null })).toBe("Claude Code for Alex");
    expect(sourceWord({ kind: "import", by: null, importedFrom: { kind: "github", repo: "acme-example/skills" } })).toBe("GitHub");
    expect(sourceWord({ kind: "import", by: null, importedFrom: { kind: "upload", fileName: "launch-email.zip" } })).toBe("Uploaded");
  });

  it("shows when it is used without the words every one starts with", () => {
    expect(whenLine("Use this when a client asks where things stand.")).toBe("When a client asks where things stand.");
    expect(whenLine("use this skill for launch emails")).toBe("For launch emails");
    expect(whenLine(" Writes a brief on a company. Use this when someone asks for one. ")).toBe("Writes a brief on a company. Use this when someone asks for one.");
    expect(whenLine("Use this whenever a call ended")).toBe("Use this whenever a call ended");
    expect(whenLine(null)).toBe("");
  });

  it("names who made a change", () => {
    expect(authorName({ userId: "u", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } })).toBe("Claude Code for Alex Morgan");
    expect(authorName({ userId: "u", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } }, true)).toBe("Claude Code for Alex");
    expect(authorName(null)).toBe("Someone");
  });
});

describe("sourceLine", () => {
  it("says who made it and when", () => {
    expect(sourceLine(skill().source)).toBe("Made by Sam Taylor · Dec 1");
    expect(sourceLine({ kind: "agent", by: { userId: "u", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } }, importedFrom: null })).toBe("Made by Claude Code for Alex Morgan");
  });

  it("labels imports and uploads with where they came from", () => {
    expect(sourceLine({ kind: "import", by: null, importedFrom: { kind: "github", repo: "acme-example/skills", sha: "a1b2c3d4e5f6" } })).toBe("Imported from github.com/acme-example/skills · a1b2c3d");
    expect(sourceLine({ kind: "import", by: { userId: "u", name: "Alex Morgan", agent: null }, importedFrom: { kind: "upload", fileName: "launch-email.zip" } })).toBe("Uploaded by Alex Morgan · launch-email.zip");
  });

  it("names a skill made by someone who left", () => {
    expect(sourceLine({ kind: "person", by: null, importedFrom: null })).toBe("Made by a former member");
  });
});

describe("stateChip", () => {
  it("shows nothing for a skill that's plainly on", () => {
    expect(stateChip(skill())).toBeNull();
  });

  it("says Off, Needs a look, or No description", () => {
    expect(stateChip(skill({ state: "off" }))?.label).toBe("Off");
    expect(stateChip(skill({ state: "held" }))).toEqual({ label: "Needs a look", tone: "warning" });
    expect(stateChip(skill({ description: null }))?.label).toBe("No description");
    expect(stateChip(skill({ description: "  " }))?.label).toBe("No description");
  });

  it("asks for a better line when it's missing or vague", () => {
    expect(descriptionHint(null)).toMatch(/say the job/);
    expect(descriptionHint("Emails")).toMatch(/say the job/);
    expect(descriptionHint("Use this when writing a launch email for Fernway.")).toBeNull();
  });
});

describe("skillFile", () => {
  it("writes the name and description in front matter, then the instructions", () => {
    expect(skillFile({ title: "Launch email", description: "Use this when writing a launch email for Fernway.", instructions: "1. Start from template.md.\n" })).toBe(
      "---\nname: launch-email\ndescription: Use this when writing a launch email for Fernway.\n---\n\n1. Start from template.md.\n",
    );
  });

  it("quotes a description YAML would misread", () => {
    expect(skillFile({ title: "Launch email", description: "Use this when: the launch moves", instructions: "" })).toContain('description: "Use this when: the launch moves"');
  });

  it("starts empty instructions with the title", () => {
    expect(skillFile({ title: "Launch email", description: "Use this when writing one.", instructions: "  " })).toMatch(/---\n\n# Launch email\n$/);
  });

  it("says where it's saved", () => {
    expect(skillFolderPath({ scope: "team", teamName: "Fernway" }, "Launch email")).toBe("Fernway/Skills/Launch email");
    expect(skillFolderPath({ scope: "personal" }, "My weekly summary")).toBe("Private/Skills/My weekly summary");
    expect(skillFolderPath({ scope: "workspace" }, "")).toBe("Skills/Untitled skill");
  });

  it("lists the keys agents don't get", () => {
    expect(listed([])).toBe("");
    expect(listed(["allowed-tools", "hooks"])).toBe("allowed-tools and hooks");
  });
});

describe("skills of a part", () => {
  const parts: SkillPart[] = [
    { scope: "workspace", team: null, project: null, skills: [skill({ id: "w", scope: "workspace", team: null, title: "Client status update", name: "client-status-update" })] },
    { scope: "team", team: { id: "fern", name: "Fernway" }, project: null, skills: [skill()] },
    { scope: "project", team: { id: "fern", name: "Fernway" }, project: { id: "spring", name: "Spring launch" }, skills: [skill({ id: "p", scope: "project", name: "countdown" })] },
    { scope: "team", team: { id: "copp", name: "Coppervale" }, project: null, skills: [skill({ id: "c", team: { id: "copp", name: "Coppervale" }, name: "invoice-follow-up" })] },
    { scope: "personal", team: null, project: null, skills: [skill({ id: "me", scope: "personal", team: null, name: "my-weekly-summary" })] },
  ];

  it("holds a teamspace's own, then its projects'", () => {
    const fernway = skillsFor(parts, { scope: "team", teamId: "fern" });
    expect(fernway.own.map((item) => item.name)).toEqual(["launch-email"]);
    expect(fernway.projects.map((group) => [group.project.name, group.skills.map((item) => item.name)])).toEqual([["Spring launch", ["countdown"]]]);
    expect(skillsFor(parts, { scope: "personal" }).own.map((item) => item.name)).toEqual(["my-weekly-summary"]);
    expect(skillsFor(undefined, { scope: "workspace" })).toEqual({ own: [], projects: [] });
  });

  it("finds the skill a step names, by name, place-qualified name or title", () => {
    const all = allSkills(parts);
    expect(skillForStep(all, "launch-email")?.id).toBe(skill().id);
    expect(skillForStep(all, "workspace/client-status-update")?.id).toBe("w");
    expect(skillForStep(all, "Launch email")?.id).toBe(skill().id);
    expect(skillForStep(all, "press-release")).toBeNull();
    expect(skillForStep(all, null)).toBeNull();
  });
});
