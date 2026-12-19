/*
 * The Skills page (P17; contracts/skills-catalog.md): the skills the person can open ("Added") and
 * Otterflo's verified skills not added yet, by category, with search. Verified: Otterflo wrote and
 * checked it, and the copy is unchanged; Custom: the workspace's own (made here, imported, or a
 * verified copy someone edited). Plain functions over the two lists, for the tests.
 */
import type { CatalogSkill, Skill, SkillCategory } from "./types";

/** The categories, in the page's order, with the words it shows. */
export const SKILL_CATEGORIES: ReadonlyArray<{ id: SkillCategory; title: string }> = [
  { id: "sales", title: "Sales" },
  { id: "marketing", title: "Marketing" },
  { id: "writing", title: "Writing" },
  { id: "research", title: "Research" },
  { id: "engineering", title: "Engineering" },
  { id: "support", title: "Customer support" },
  { id: "design", title: "Design" },
  { id: "finance", title: "Finance/Accounting" },
  { id: "operations", title: "Operations" },
  { id: "data", title: "Data/Analytics" },
];

/** A selected category: one of the list, `all`, or `other` (added skills that have none). */
export type SkillCategoryFilter = SkillCategory | "all" | "other";

/** The short word on a card ("Finance", not "Finance/Accounting"). */
const SHORT: Partial<Record<SkillCategory, string>> = { support: "Support", finance: "Finance", data: "Data" };

export function isSkillCategory(value: unknown): value is SkillCategory {
  return typeof value === "string" && SKILL_CATEGORIES.some((row) => row.id === value);
}

export function categoryTitle(id: SkillCategoryFilter): string {
  if (id === "all") return "All skills";
  if (id === "other") return "Other";
  return SKILL_CATEGORIES.find((row) => row.id === id)?.title ?? id;
}

export function categoryWord(id: string | null | undefined): string | null {
  if (!id) return null;
  return isSkillCategory(id) ? (SHORT[id] ?? categoryTitle(id)) : null;
}

/** An added skill's category: the verified skill's it was copied from; the workspace's own have none. */
export function skillCategory(skill: Pick<Skill, "catalog">): SkillCategory | null {
  const id = skill.catalog?.category;
  return isSkillCategory(id) ? id : null;
}

/** Verified while it is Otterflo's unchanged copy; everything else the workspace made is Custom. */
export function skillKind(skill: Pick<Skill, "catalog">): "verified" | "custom" {
  return skill.catalog?.verified ? "verified" : "custom";
}

/** The verified skills not added yet: the page's lower section. Added ones show as Added. */
export function notAdded(catalog: readonly CatalogSkill[], skills: readonly Pick<Skill, "id" | "catalog">[]): CatalogSkill[] {
  const copied = new Set(skills.flatMap((skill) => (skill.catalog ? [skill.catalog.id] : [])));
  const open = new Set(skills.map((skill) => skill.id));
  return catalog.filter((entry) => !copied.has(entry.id) && !(entry.added && open.has(entry.added)));
}

/** "18 / 64": the skills added, and those plus the verified ones that could be. */
export function skillsCount(skills: readonly Pick<Skill, "id" | "catalog">[], catalog: readonly CatalogSkill[]): { added: number; total: number } {
  return { added: skills.length, total: skills.length + notAdded(catalog, skills).length };
}

const words = (text: string) => text.toLowerCase().trim();

export function skillMatches(skill: Pick<Skill, "title" | "description" | "name">, query: string): boolean {
  const q = words(query);
  return !q || words(`${skill.title} ${skill.name} ${skill.description ?? ""}`).includes(q);
}

export function catalogMatches(entry: Pick<CatalogSkill, "title" | "summary">, query: string): boolean {
  const q = words(query);
  return !q || words(`${entry.title} ${entry.summary}`).includes(q);
}

/** Whether an added skill is in the selected category. */
export function skillInCategory(skill: Pick<Skill, "catalog">, category: SkillCategoryFilter): boolean {
  if (category === "all") return true;
  const own = skillCategory(skill);
  return category === "other" ? own === null : own === category;
}

/**
 * The category list: All skills, each category with something in it (added or verified), in the
 * list's order, then Other for added skills that have none. Counts follow the search.
 */
export function categoryRows(skills: readonly Pick<Skill, "catalog">[], ready: readonly Pick<CatalogSkill, "category">[]): Array<{ id: SkillCategoryFilter; title: string; count: number }> {
  const counts = new Map<string, number>();
  for (const skill of skills) {
    const id = skillCategory(skill) ?? "other";
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const entry of ready) if (isSkillCategory(entry.category)) counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1);
  const rows: Array<{ id: SkillCategoryFilter; title: string; count: number }> = [{ id: "all", title: categoryTitle("all"), count: skills.length + ready.length }];
  for (const row of SKILL_CATEGORIES) if (counts.get(row.id)) rows.push({ id: row.id, title: row.title, count: counts.get(row.id)! });
  if (counts.get("other")) rows.push({ id: "other", title: categoryTitle("other"), count: counts.get("other")! });
  return rows;
}

/** Where an added skill lives, as its card says it: "Everyone", "Fernway", "Fernway › Launch", "Only you". */
export function placeWords(skill: Pick<Skill, "scope" | "team" | "project">): string {
  if (skill.scope === "workspace") return "Everyone";
  if (skill.scope === "personal") return "Only you";
  if (skill.project && skill.team) return `${skill.team.name} › ${skill.project.name}`;
  return skill.team?.name ?? "A team folder";
}

/** "Sales · by Sam Taylor", "Support · from Otterflo", "by Alex Morgan", "from GitHub". */
export function byLine(skill: Pick<Skill, "catalog" | "source">): string {
  const category = categoryWord(skill.catalog?.category);
  const from = skill.source.importedFrom?.kind;
  const who =
    skillKind(skill) === "verified"
      ? "from Otterflo"
      : skill.source.kind === "import" && from === "github"
        ? "from GitHub"
        : skill.source.by
          ? `by ${skill.source.by.agent ? `${skill.source.by.agent.name} for ${skill.source.by.name}` : skill.source.by.name}`
          : "by a former member";
  return category ? `${category} · ${who}` : who;
}

/** "14 uses this week", "1 use this week", "not used yet"; an older server without the week's count: "Used 12 times". */
export function usesLine(skill: Pick<Skill, "weekUses" | "usedTimes">): string {
  if (skill.weekUses === undefined) return skill.usedTimes === 0 ? "not used yet" : `Used ${skill.usedTimes.toLocaleString("en-US")} ${skill.usedTimes === 1 ? "time" : "times"}`;
  if (skill.weekUses > 0) return `${skill.weekUses.toLocaleString("en-US")} ${skill.weekUses === 1 ? "use" : "uses"} this week`;
  return skill.usedTimes === 0 ? "not used yet" : "not used this week";
}

/** What a verified skill works with: "Built-in Lookups", "HubSpot", or the first two named. */
export function worksWithLine(ids: readonly string[], names: ReadonlyMap<string, string>): string | null {
  const named = ids.map((id) => (id === "lookups" ? "Built-in Lookups" : (names.get(id) ?? id.replace(/(^|-)([a-z])/g, (_, dash: string, letter: string) => `${dash ? " " : ""}${letter.toUpperCase()}`))));
  if (named.length === 0) return null;
  return named.length > 2 ? `${named.slice(0, 2).join(", ")} +${named.length - 2}` : named.join(", ");
}
