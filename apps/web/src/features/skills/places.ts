/*
 * Where a skill can be made or imported ("Lives in"): How we work (the workspace's, owners and
 * admins), each teamspace the person can write, and their own Private (contracts/skills.md,
 * "Scopes"). As plain functions over the teams and the person's rights, so tests need no token.
 */
import type { Team } from "@/lib/api/types";
import type { SkillScope, SkillTarget } from "./types";

export interface SkillPlace {
  /** `workspace`, `personal` or `team:<id>`. */
  key: string;
  label: string;
  target: SkillTarget;
  /** The team, to draw its square. */
  team: Team | null;
  /** "Agents working in Fernway can use it. Pick Private to keep it to yourself." */
  hint: string;
  /** "Only people who can edit Fernway can add skills there." */
  rule: string;
}

export function placeKey(target: SkillTarget): string {
  if (target.scope === "workspace") return "workspace";
  if (target.scope === "personal") return "personal";
  return `team:${target.teamId ?? ""}`;
}

/** The places the person can put a skill, in the Guide's order: How we work, teamspaces (General first), Private. */
export function skillPlaces(input: { teams: readonly Team[]; canManage: boolean; canWrite: (team: Team) => boolean; workspaceName: string }): SkillPlace[] {
  const places: SkillPlace[] = [];
  if (input.canManage) {
    places.push({
      key: "workspace",
      label: "How we work",
      target: { scope: "workspace" },
      team: null,
      hint: `Every agent in ${input.workspaceName} can use it, clients' included.`,
      rule: "Only owners and admins can add skills for everyone.",
    });
  }
  const teams = input.teams.filter((team) => team.isMember).sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral));
  for (const team of teams) {
    if (!input.canWrite(team)) continue;
    places.push({
      key: `team:${team.id}`,
      label: `${team.name} › Skills`,
      target: { scope: "team", teamId: team.id },
      team,
      hint: `Agents working in ${team.name} can use it. Pick Private to keep it to yourself.`,
      rule: `Only people who can edit ${team.name} can add skills there.`,
    });
  }
  places.push({
    key: "personal",
    label: "Private › Skills",
    target: { scope: "personal" },
    team: null,
    hint: "Only your own agents can use it, and only where only you read.",
    rule: "Only you can see the skills in your Private.",
  });
  return places;
}

/** The place a page asked for, when the person can put a skill there; else the first teamspace, else Private. */
export function defaultPlace(places: readonly SkillPlace[], wanted: { scope?: SkillScope; teamId?: string } | null | undefined): SkillPlace | null {
  if (wanted?.scope) {
    const key = wanted.scope === "team" || wanted.scope === "project" ? `team:${wanted.teamId ?? ""}` : wanted.scope;
    const match = places.find((place) => place.key === key);
    if (match) return match;
  }
  return places.find((place) => place.target.scope === "team" && !place.team?.isGeneral) ?? places.find((place) => place.target.scope === "team") ?? places[places.length - 1] ?? null;
}

// Uploads ------------------------------------------------------------------------------------

export interface PickedFile {
  /** The path inside what was picked: `Launch email/SKILL.md`. */
  path: string;
  size: number;
}

export interface UploadCheck {
  /** The skill folders found: the folders that hold a SKILL.md. */
  skills: string[];
  problem: string | null;
}

const MAX_FILES = 50;
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * A folder pick, checked before it is sent (contracts/skills.md, "Imports"): it must hold a
 * SKILL.md, no path may leave the folder, and no skill may pass 50 files or 5 MiB. The API checks
 * the same again, with links and zip bombs, and refuses the whole upload on any of them.
 */
export function checkFolderUpload(files: readonly PickedFile[]): UploadCheck {
  if (files.length === 0) return { skills: [], problem: "That folder is empty." };
  if (files.some((file) => file.path.startsWith("/") || file.path.split("/").includes(".."))) {
    return { skills: [], problem: "A file's path leaves the folder, so nothing was uploaded." };
  }
  const markers = files.filter((file) => /(^|\/)skill\.md$/i.test(file.path)).map((file) => file.path.split("/").slice(0, -1).join("/"));
  if (markers.length === 0) return { skills: [], problem: "There's no SKILL.md in that folder. A skill is a folder with a SKILL.md." };
  // Each file belongs to the nearest skill folder above it.
  const owner = (path: string) =>
    markers
      .filter((folder) => folder === "" || path === folder || path.startsWith(`${folder}/`))
      .sort((a, b) => b.length - a.length)[0];
  const sizes = new Map<string, { count: number; bytes: number }>();
  for (const file of files) {
    const folder = owner(file.path);
    if (folder === undefined) continue;
    const entry = sizes.get(folder) ?? { count: 0, bytes: 0 };
    entry.count += 1;
    entry.bytes += file.size;
    sizes.set(folder, entry);
  }
  for (const [folder, entry] of sizes) {
    const name = folder.split("/").pop() || "The skill";
    if (entry.count > MAX_FILES) return { skills: [], problem: `${name} has ${entry.count} files. A skill can hold at most ${MAX_FILES}.` };
    if (entry.bytes > MAX_BYTES) return { skills: [], problem: `${name} is over 5 MB. A skill can hold at most 5 MB.` };
  }
  return { skills: markers.map((folder) => folder.split("/").pop() || "Skill"), problem: null };
}

/** "github.com/acme-example/skills", "https://github.com/acme-example/skills.git", "acme-example/skills" → `acme-example/skills`; null when it isn't a repository. */
export function githubRepo(text: string): string | null {
  const cleaned = text
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/^github\.com\//i, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
  const match = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})(?:\/tree\/([^/]+)(?:\/(.+))?)?$/.exec(cleaned);
  return match ? `${match[1]}/${match[2]}` : null;
}

/** A GitHub address's branch and path, when it names them (`…/tree/main/skills`). */
export function githubTree(text: string): { ref?: string; path?: string } {
  const match = /\/tree\/([^/]+)(?:\/(.+?))?\/*$/.exec(text.trim());
  return match ? { ref: match[1], path: match[2] } : {};
}
