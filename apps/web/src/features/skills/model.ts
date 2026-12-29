/*
 * Skills' words and rules as plain functions (contracts/skills.md, "Names", "UI contract"): the
 * name Otterflo makes from a title, where a skill lives, how often it was used, where it came
 * from, its state chip, and the SKILL.md a new skill becomes.
 */
import { at, type Target } from "@/lib/links";
import { timeAgo } from "@/features/chats/format";
import type { Skill, SkillAuthor, SkillPart, SkillScope, SkillSource, SkillTarget } from "./types";

/** Names Claude Code keeps for itself (contracts/skills.md, "Names"). */
const RESERVED = /^(synced$|anthropic-skills)/;

/**
 * "the Launch email skill" in a sentence; a title that already ends in "skill" (a new skill's
 * "Untitled skill") isn't followed by another one.
 */
export function theSkill(title: string): string {
  const trimmed = title.trim();
  return /\bskills?$/i.test(trimmed) ? `the ${trimmed}` : `the ${trimmed} skill`;
}

/** A valid id: 1 to 64 lower-case letters, digits and single hyphens, none at the ends. */
export const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * The name Otterflo makes from a title: accents dropped, letters and digits in lower case, every
 * run of anything else one hyphen, no hyphens at the ends, cut to 64 at a hyphen. Nothing left:
 * `skill`. "Launch email" → `launch-email`, "Hearth & Co. holiday email" → `hearth-co-holiday-email`.
 */
export function skillName(title: string): string {
  let name = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (name.length > 64) {
    const cut = name.slice(0, 64);
    const hyphen = cut.lastIndexOf("-");
    name = (hyphen > 0 ? cut.slice(0, hyphen) : cut).replace(/-+$/, "");
  }
  if (!name) return "skill";
  // Names Claude Code keeps for itself get a prefix, so they stay readable and never collide.
  if (RESERVED.test(name)) name = `skill-${name}`.slice(0, 64).replace(/-+$/, "");
  return name;
}

/** A name unique among `taken`: `-2`, `-3` after it when it isn't. */
export function uniqueSkillName(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(name)) return name;
  for (let n = 2; ; n++) if (!used.has(`${name}-${n}`)) return `${name}-${n}`;
}

/** Where a skill lives, in a person's words: "Fernway", "Fernway · Holiday drop", "Just for you", "Acme Studio". */
export function skillWhere(skill: Pick<Skill, "scope" | "team" | "project">, workspaceName: string): string {
  switch (skill.scope) {
    case "personal":
      return "Just for you";
    case "workspace":
      return workspaceName;
    case "project":
      return [skill.team?.name, skill.project?.name].filter(Boolean).join(" · ") || "A project";
    default:
      return skill.team?.name ?? "A team folder";
  }
}

/** "Used 12 times · last 2 days ago", "Used once · last Yesterday", "Not used yet". */
export function usageLine(skill: Pick<Skill, "usedTimes" | "lastUsedAt">, now: Date = new Date()): string {
  if (!skill.usedTimes) return "Not used yet";
  const times = skill.usedTimes === 1 ? "Used once" : `Used ${skill.usedTimes} times`;
  return skill.lastUsedAt ? `${times} · last ${lastUsed(skill.lastUsedAt, now)}` : times;
}

/** "2h ago", "2d ago", "1w ago": short, as the Guide's rows say it. */
export function lastUsed(iso: string, now: Date = new Date()): string {
  const ms = now.getTime() - Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "Claude Code for Alex", "Sam Taylor": who made a change. */
export function authorName(by: SkillAuthor | null | undefined, short = false): string {
  if (!by) return "Someone";
  const person = short ? (by.name.split(/\s+/)[0] ?? by.name) : by.name;
  return by.agent ? `${by.agent.name} for ${person}` : by.name;
}

/** The source as a row's small word: "Sam Taylor", "Claude Code for Alex", "GitHub", "Uploaded". */
export function sourceWord(source: SkillSource): string {
  if (source.kind === "import") return source.importedFrom?.kind === "upload" ? "Uploaded" : source.importedFrom?.kind === "catalog" ? "Otterflo" : "GitHub";
  return authorName(source.by, true);
}

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

/**
 * The page header's line: "Made by Sam Taylor · Dec 1", "Made by Claude Code for Alex Morgan",
 * "Imported from github.com/acme-example/skills · a1b2c3d", "Uploaded by Alex Morgan · launch-email.zip".
 */
export function sourceLine(source: SkillSource): string {
  const from = source.importedFrom;
  if (source.kind === "import" && from?.kind === "github") {
    return [`Imported from github.com/${from.repo ?? ""}`, from.sha ? from.sha.slice(0, 7) : null].filter(Boolean).join(" · ");
  }
  if (source.kind === "import" && from?.kind === "catalog") {
    return [`Added from Otterflo's verified skills by ${source.by?.name ?? "someone"}`, day(source.at)].filter(Boolean).join(" · ");
  }
  if (source.kind === "import" && from?.kind === "upload") {
    return [`Uploaded by ${source.by?.name ?? "someone"}`, from.fileName].filter(Boolean).join(" · ");
  }
  if (source.copiedFrom) return `Copied from ${source.copiedFrom}`;
  const by = source.by ? `Made by ${authorName(source.by)}` : "Made by a former member";
  return [by, day(source.at)].filter(Boolean).join(" · ");
}

export type SkillChip = { label: "Off" | "Needs a look" | "No description"; tone: "muted" | "warning" };

/** The chip a row shows when a skill isn't plainly on. */
export function stateChip(skill: Pick<Skill, "state" | "description">): SkillChip | null {
  if (skill.state === "held") return { label: "Needs a look", tone: "warning" };
  if (skill.state === "off") return { label: "Off", tone: "muted" };
  if (!skill.description?.trim()) return { label: "No description", tone: "warning" };
  return null;
}

/** A description that's missing or too vague to pick a skill by. */
export function descriptionHint(description: string | null | undefined): string | null {
  const text = description?.trim() ?? "";
  if (!text) return "Agents pick skills by this line: say the job and when it comes up.";
  if (text.length < 24) return "Agents pick skills by this line: say the job and when it comes up.";
  return null;
}

/** The "use this when…" line as a row shows it. Most start with the same words: "When a customer writes" for "Use this when a customer writes". */
export function whenLine(description: string | null | undefined): string {
  return (description ?? "").trim().replace(/^use (?:it|this(?: skill)?) (when|for|to|if|after|before)\b/i, (_, word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}

/** A YAML scalar, quoted when it has to be. */
function yamlValue(text: string): string {
  const flat = text.replace(/\s*\n\s*/g, " ").trim();
  return /^[\w(][^:#]*$/.test(flat) && !/^(true|false|null|yes|no|~)$/i.test(flat) ? flat : JSON.stringify(flat);
}

/**
 * The SKILL.md a new skill becomes (contracts/skills.md, "SKILL.md"): its name and description in
 * front matter, then the instructions.
 */
export function skillFile(input: { title: string; description: string; instructions: string }): string {
  const body = input.instructions.trim() ? `${input.instructions.trim()}\n` : `# ${input.title.trim()}\n`;
  return `---\nname: ${skillName(input.title)}\ndescription: ${yamlValue(input.description)}\n---\n\n${body}`;
}

/** Where a new skill is saved, before the API says: `Fernway/Skills/Launch email`. */
export function skillFolderPath(target: { scope: SkillScope; teamName?: string | null; projectPath?: string | null }, title: string): string {
  const name = title.trim() || "Untitled skill";
  if (target.scope === "personal") return `Private/Skills/${name}`;
  if (target.scope === "workspace") return `Skills/${name}`;
  if (target.scope === "project" && target.projectPath) return `${target.projectPath.replace(/^\/+/, "")}/Skills/${name}`;
  return `${target.teamName ?? "Team folder"}/Skills/${name}`;
}

/** A part's place as a target, to make a skill there. */
export function partTarget(part: Pick<SkillPart, "scope" | "team" | "project">): SkillTarget {
  return { scope: part.scope, teamId: part.team?.id, projectId: part.project?.id };
}

/** A skill's folder path and its file's (`/Fernway/Skills/Launch email/template.md`). */
export function skillFilePath(skill: Pick<Skill, "path">, file: string): string {
  return `${skill.path.replace(/\/+$/, "")}/${file.replace(/^\/+/, "")}`;
}

/** "Changed 2h ago" style times for history and uses. */
export function when(iso: string, now: Date = new Date()): string {
  return timeAgo(iso, now);
}

/**
 * The skill a "Used the … skill" step names, among those the reader can open: by its name as
 * agents call it (`launch-email`), its title, or a name with its place (`workspace/launch-email`).
 */
export function skillForStep(skills: readonly Skill[], named: string | null | undefined): Skill | null {
  if (!named) return null;
  const wanted = named.trim().toLowerCase();
  const bare = wanted.includes("/") ? wanted.split("/").pop()! : wanted;
  return skills.find((skill) => skill.name === bare || skill.id === named) ?? skills.find((skill) => skill.title.toLowerCase() === wanted) ?? null;
}

/** Every skill in a parts answer, in its order. */
export function allSkills(parts: readonly SkillPart[] | undefined): Skill[] {
  return (parts ?? []).flatMap((part) => part.skills);
}

/** The skills of one Guide part: the workspace's, a teamspace's (its projects' after), or the person's own. */
export function skillsFor(parts: readonly SkillPart[] | undefined, where: { scope: "workspace" } | { scope: "personal" } | { scope: "team"; teamId: string }): {
  own: Skill[];
  projects: { project: { id: string; name: string }; skills: Skill[] }[];
} {
  const list = parts ?? [];
  if (where.scope !== "team") return { own: list.filter((part) => part.scope === where.scope).flatMap((part) => part.skills), projects: [] };
  const own = list.filter((part) => part.scope === "team" && part.team?.id === where.teamId).flatMap((part) => part.skills);
  const projects = list
    .filter((part) => part.scope === "project" && part.team?.id === where.teamId && part.project)
    .map((part) => ({ project: part.project!, skills: part.skills }))
    .filter((group) => group.skills.length > 0);
  return { own, projects };
}

/** "hooks", "hooks and model", "hooks, model and shell". */
export function listed(words: readonly string[]): string {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** The title New skill starts with (the API names it from the first real title). */
export const UNTITLED_SKILL = "Untitled skill";

/** "Untitled skill", "Untitled skill 2": a new skill nobody has named yet. */
export function isUntitledTitle(title: string): boolean {
  return /^untitled skill(?: \d+)?$/i.test(title.trim());
}

/** A new skill's light start: the steps, and what to check before it goes out, as ordinary text. */
export const SKILL_TEMPLATE = "## Steps\n\n1. Start from …\n2. Then …\n\n## Before it goes out\n\n- Check …\n";

/**
 * Where a skill opens: a skill in a folder (a teamspace's, a project's, Private's) is a tab in
 * Home's workbench at its folder's file address, beside the chat, as a design is; the workspace's
 * own skills, stored by Otterflo with no folder, open on their own page.
 */
export function skillTarget(skill: Pick<Skill, "id" | "name" | "scope"> & { title?: string | null }): Target {
  return skill.scope === "workspace" ? at.skill(skill) : at.file({ id: skill.id, name: skill.title ?? skill.name });
}
