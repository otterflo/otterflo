/*
 * The skills list as agents get it at a run's start (contracts/skills.md, "The list"): one line a
 * skill, its name, where it lives and its "use this when…" cut to 200 characters, within 1,000
 * tokens counted as characters ÷ 4. The Guide's For Agents view shows these lines, and each
 * skill's SKILL.md with the front matter keys agents don't get marked.
 */
import type { Skill, SkillDetail } from "./types";
import { skillWhere } from "./model";

/** The list's budget at start, in tokens (`SKILLS_LIST_TOKENS`). */
export const LIST_TOKENS = 1000;

/** At most this many skills in the list. */
export const LIST_MAX = 30;

/** Front matter keys Otterflo leaves out of what agents get (contracts/skills.md, "SKILL.md"). */
export const DROPPED_KEYS: readonly string[] = ["allowed-tools", "hooks", "shell", "model", "effort", "context", "agent", "background"];

/** Whether agents get a skill in the list: on, and listed (it has a description, and isn't for people to name only). */
export function inList(skill: Pick<Skill, "state" | "listed" | "description">): boolean {
  return skill.state === "on" && skill.listed && Boolean(skill.description?.trim());
}

/** "- launch-email · Fernway · Use this when writing a launch email for Fernway…". */
export function listLine(skill: Pick<Skill, "name" | "scope" | "team" | "project" | "description">, workspaceName: string): string {
  const description = (skill.description ?? "").replace(/\s+/g, " ").trim();
  const cut = description.length > 200 ? `${description.slice(0, 199).trimEnd()}…` : description;
  return `- ${skill.name} · ${skillWhere(skill, workspaceName)} · ${cut}`;
}

/** Tokens as the generated files count them: characters ÷ 4, rounded up. */
export function tokensOf(text: string): number {
  return Math.ceil(text.length / 4);
}

/** "9 skills listed · about 610 of 1,000 tokens". */
export function budgetLine(count: number, tokens: number): string {
  return `${count} ${count === 1 ? "skill" : "skills"} listed · about ${tokens.toLocaleString("en-US")} of ${LIST_TOKENS.toLocaleString("en-US")} tokens`;
}

/** A front matter value as YAML shows it. */
function yamlValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return /[:#\n"]|^\s|\s$/.test(value) ? JSON.stringify(value) : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

export interface FrontMatterLine {
  key: string;
  text: string;
  /** A key Otterflo leaves out of the copies agents read. */
  dropped: boolean;
}

/** The front matter as lines, each key marked when agents don't get it. */
export function frontMatterLines(frontMatter: Record<string, unknown>, droppedKeys: readonly string[] = []): FrontMatterLine[] {
  const dropped = new Set([...droppedKeys, ...DROPPED_KEYS.filter((key) => key in frontMatter)]);
  return Object.entries(frontMatter)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => ({ key, text: `${key}: ${yamlValue(value)}`, dropped: dropped.has(key) }));
}

/** A skill's SKILL.md as people wrote it: front matter, then the instructions. */
export function skillMarkdown(skill: Pick<SkillDetail, "frontMatter" | "instructions" | "droppedKeys">): string {
  const lines = frontMatterLines(skill.frontMatter, skill.droppedKeys);
  const head = lines.length ? `---\n${lines.map((line) => line.text).join("\n")}\n---\n\n` : "";
  return `${head}${skill.instructions.replace(/^\n+/, "")}`;
}
