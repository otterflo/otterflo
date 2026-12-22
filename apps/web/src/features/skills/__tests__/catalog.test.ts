import { describe, expect, it } from "vitest";
import { byLine, categoryRows, notAdded, placeWords, skillInCategory, skillKind, skillsCount, usesLine, worksWithLine } from "../catalog";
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

describe("Skills (P17): verified and custom", () => {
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
    expect(byLine(skill("a"))).toBe("by Sam Taylor");
    expect(byLine(copy("a", "support", "support", true))).toBe("Support · from Otterflo");
    expect(byLine(copy("a", "deal", "sales", false))).toBe("Sales · by Alex Morgan");
    expect(byLine(skill("a", { source: { kind: "import", by: null, importedFrom: { kind: "github", repo: "acme-example/skills" } } }))).toBe("from GitHub");
    expect(usesLine(skill("a", { weekUses: 14, usedTimes: 40 }))).toBe("14 uses this week");
    expect(usesLine(skill("a", { weekUses: 1, usedTimes: 1 }))).toBe("1 use this week");
    expect(usesLine(skill("a", { weekUses: 0, usedTimes: 0 }))).toBe("not used yet");
    expect(usesLine(skill("a", { weekUses: 0, usedTimes: 5 }))).toBe("not used this week");
    expect(usesLine(skill("a", { usedTimes: 12 }))).toBe("Used 12 times");
  });

  it("names what a verified skill works with: the built-in lookups, plugins by their catalog name", () => {
    const names = new Map([["hubspot", "HubSpot"]]);
    expect(worksWithLine(["lookups"], names)).toBe("Built-in Lookups");
    expect(worksWithLine(["hubspot", "google-drive"], names)).toBe("HubSpot, Google Drive");
    expect(worksWithLine(["hubspot", "lookups", "slack"], names)).toBe("HubSpot, Built-in Lookups +1");
    expect(worksWithLine([], names)).toBeNull();
  });

  it("keeps the tab, category and search the page knows", () => {
    expect(validateSkillsSearch({ tab: "added", category: "sales", q: " brief " })).toEqual({ tab: "added", category: "sales", q: " brief " });
    expect(validateSkillsSearch({ category: "other" })).toEqual({ category: "other" });
    expect(validateSkillsSearch({ tab: "all", category: "nope", q: " " })).toEqual({});
  });
});
