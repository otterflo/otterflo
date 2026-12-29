import { describe, expect, it } from "vitest";
import { categoryRows, madeLine, notAdded, placeWords, skillInCategory, skillKind, skillsCount, weekLine, worksWith, worksWithLine } from "../catalog";
import { validateSkillsSearch } from "../routes";
import type { CatalogSkill, Skill } from "../types";

const entry = (id: string, category: string): CatalogSkill => ({ id, title: id, category, summary: `${id} summary`, worksWith: [], updatedAt: "2026-12-19T00:00:00.000Z", added: null });
const skill = (id: string, extra: Partial<Skill> = {}): Skill =>
  ({
    id,
    title: id,
    name: id,
    description: null,
    scope: "team",
    team: { id: "t-fernway", name: "Fernway" },
    project: null,
    source: { kind: "person", by: { userId: "u-sam", name: "Sam Taylor", agent: null }, importedFrom: null },
    usedTimes: 0,
    catalog: null,
    ...extra,
  }) as Skill;
const copy = (id: string, of: string, category: string, verified: boolean) =>
  skill(id, { catalog: { id: of, title: `Title of ${of}`, category, version: "2026-12-19", verified }, source: { kind: "import", by: { userId: "u-alex", name: "Alex Morgan", agent: null }, importedFrom: { kind: "catalog" } } });

describe("Skills: verified and custom", () => {
  it("is Verified while it is Otterflo's unchanged copy, and Custom once edited or the workspace's own", () => {
    expect(skillKind(copy("a", "research", "research", true))).toBe("verified");
    expect(skillKind(copy("a", "research", "research", false))).toBe("custom");
    expect(skillKind(skill("own"))).toBe("custom");
  });

  it("lists the verified skills not added yet, and counts added of added and verified", () => {
    const catalog = [entry("research", "research"), entry("social", "marketing"), { ...entry("close", "finance"), added: "c1" }];
    const skills = [copy("r1", "research", "research", true), skill("own"), skill("c1")];
    expect(notAdded(catalog, skills).map((row) => row.id)).toEqual(["social"]);
    expect(skillsCount(skills, catalog)).toEqual({ added: 3, total: 4 });
    expect(skillsCount([], catalog)).toEqual({ added: 0, total: 3 });
  });

  it("lists categories with something in them, in order, then Other for the workspace's own", () => {
    const rows = categoryRows([copy("r1", "research", "research", true), copy("s1", "deal", "sales", false), skill("own")], [entry("social", "marketing"), entry("close", "finance"), entry("odd", "nope")]);
    expect(rows.map((row) => `${row.title} ${row.count}`)).toEqual(["All skills 6", "Sales 1", "Marketing 1", "Research 1", "Finance/Accounting 1", "Other 1"]);
    expect(skillInCategory(skill("own"), "other")).toBe(true);
    expect(skillInCategory(copy("s1", "deal", "sales", false), "sales")).toBe(true);
    expect(skillInCategory(copy("s1", "deal", "sales", false), "all")).toBe(true);
  });

  it("says where it lives, who made it, and how much it was used", () => {
    expect(placeWords(skill("a", { scope: "workspace", team: null }))).toBe("Everyone");
    expect(placeWords(skill("a", { scope: "personal", team: null }))).toBe("Only you");
    expect(placeWords(skill("a"))).toBe("Fernway");
    expect(placeWords(skill("a", { scope: "project", project: { id: "p", name: "Launch" } }))).toBe("Fernway › Launch");
    expect(weekLine(skill("a", { weekUses: 1400, usedTimes: 4000 }))).toBe("1,400 this week");
    expect(weekLine(skill("a", { weekUses: 0, usedTimes: 0 }))).toBe("Not used yet");
    expect(weekLine(skill("a", { weekUses: 0, usedTimes: 5 }))).toBe("None this week");
    expect(weekLine(skill("a", { usedTimes: 12 }))).toBe("12 uses");
    expect(weekLine(skill("a", { usedTimes: 1 }))).toBe("1 use");
  });

  it("says where it comes from, to the person reading", () => {
    const from = (kind: "github" | "upload", extra: object = {}) => ({ source: { kind: "import" as const, by: { userId: "u-sam", name: "Sam Taylor", agent: null }, importedFrom: { kind, ...extra } } });
    expect(madeLine(skill("a"), "u-alex")).toBe("Made by Sam Taylor");
    expect(madeLine(skill("a"), "u-sam")).toBe("Made by you");
    expect(madeLine(skill("a", { source: { kind: "agent", by: { userId: "u-sam", name: "Sam Taylor", agent: { id: "otterflo", name: "Otterflo" } }, importedFrom: null } }), "u-sam")).toBe("Made by Otterflo for Sam");
    expect(madeLine(skill("a", { source: { kind: "person", by: null, importedFrom: null } }), "u-alex")).toBe("Made by a former member");
    expect(madeLine(skill("a", from("upload")), "u-alex")).toBe("Uploaded by Sam Taylor");
    expect(madeLine(skill("a", from("github", { repo: "acme-example/skills" })), "u-alex")).toBe("From acme-example/skills");
    expect(madeLine(skill("a", from("github")), "u-alex")).toBe("From GitHub");
  });

  it("says what an edited copy is based on, and nothing more about one that is still Otterflo's", () => {
    expect(madeLine(copy("a", "deal", "sales", false), "u-alex")).toBe("Based on Title of deal");
    expect(madeLine({ ...copy("a", "deal", "sales", false), title: "Title of deal" }, "u-alex")).toBe("Based on a verified skill");
    expect(madeLine(copy("a", "support", "support", true), "u-alex")).toBeNull();
  });

  it("names what a verified skill works with: the built-in lookups, plugins by their catalog name", () => {
    const names = new Map([["hubspot", "HubSpot"]]);
    const line = (...ids: string[]) => worksWithLine(worksWith(ids, names));
    expect(line("lookups")).toBe("Works with Built-in Lookups");
    expect(line("hubspot", "google-drive")).toBe("Works with HubSpot and Google Drive");
    expect(line("hubspot", "lookups", "slack")).toBe("Works with HubSpot, Built-in Lookups and Slack");
    expect(line()).toBeNull();
  });

  it("keeps the tab, category and search the page knows", () => {
    expect(validateSkillsSearch({ tab: "added", category: "sales", q: " brief " })).toEqual({ tab: "added", category: "sales", q: " brief " });
    expect(validateSkillsSearch({ category: "other" })).toEqual({ category: "other" });
    expect(validateSkillsSearch({ tab: "all", category: "nope", q: " " })).toEqual({});
  });
});
