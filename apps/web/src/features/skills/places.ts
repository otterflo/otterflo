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
    });
  }
  places.push({
    key: "personal",
    label: "Private › Skills",
    target: { scope: "personal" },
    team: null,
    hint: "Only your own agents can use it, and only where only you read.",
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

const MB = 1024 * 1024;
/** Files in one skill beside its SKILL.md, and the size of one (contracts/skills.md, "Imports"). */
const MAX_FILES = 50;
const MAX_BYTES = 5 * MB;
/** A whole upload. The API takes 32 MB, but the proxy in front of it closes at 20 MB, with the form around the files. */
export const MAX_UPLOAD_BYTES = 19 * MB;

/** What a Mac, Windows, git and package managers leave in a folder. No skill has it. */
export const LEFT_BEHIND = /(^|\/)(\.git|node_modules|__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(\/|$)/i;

const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");
const isIn = (folder: string, path: string) => folder === "" || path.startsWith(`${folder}/`);

/** The folders with a SKILL.md, without the ones inside another: a skill is all of its folder. */
function skillFolders(files: readonly PickedFile[]): string[] {
  const all = [...new Set(files.filter((file) => /(^|\/)skill\.md$/i.test(file.path) && !LEFT_BEHIND.test(file.path)).map((file) => folderOf(file.path)))];
  return all.filter((folder) => !all.some((above) => above !== folder && isIn(above, folder)));
}

/** What of a pick goes up: the files of its skills. The rest of a repository stays where it is. */
export function skillFiles<File extends PickedFile>(files: readonly File[]): File[] {
  const folders = skillFolders(files);
  return files.filter((file) => !LEFT_BEHIND.test(file.path) && folders.some((folder) => isIn(folder, file.path)));
}

/**
 * A folder pick, checked before it is sent (contracts/skills.md, "Imports"): it must hold a
 * SKILL.md, no path may leave the folder, and no skill may pass 50 files or 5 MiB. The API checks
 * the same again, with links and zip bombs, and refuses the whole upload on any of them.
 */
export function checkFolderUpload(files: readonly PickedFile[]): UploadCheck {
  const no = (problem: string): UploadCheck => ({ skills: [], problem });
  if (files.length === 0) return no("That folder is empty.");
  if (files.some((file) => file.path.startsWith("/") || file.path.split("/").includes(".."))) return no("A file's path leaves the folder, so nothing was uploaded.");
  const folders = skillFolders(files);
  if (folders.length === 0) return no("There's no SKILL.md in that folder. A skill is a folder with a SKILL.md.");
  const sent = skillFiles(files);
  for (const folder of folders) {
    const own = sent.filter((file) => isIn(folder, file.path));
    const name = folder.split("/").pop() || "The skill";
    if (own.length - 1 > MAX_FILES) return no(`${name} has ${own.length.toLocaleString("en-US")} files. A skill can hold at most ${MAX_FILES}.`);
    if (own.reduce((sum, file) => sum + file.size, 0) > MAX_BYTES) return no(`${name} is over 5 MB. A skill can hold at most 5 MB.`);
  }
  if (sent.reduce((sum, file) => sum + file.size, 0) > MAX_UPLOAD_BYTES) return no("Those skills are over 19 MB together. Upload fewer at a time.");
  return { skills: folders.map((folder) => folder.split("/").pop() || "Skill"), problem: null };
}

/** A .zip, checked before it is sent. What is in it, the API looks at. */
export function checkZip(file: { name: string; size: number }): string | null {
  if (!/\.zip$/i.test(file.name)) return "Pick a .zip, or a folder with a SKILL.md.";
  return file.size > MAX_UPLOAD_BYTES ? "That .zip is over 19 MB. A skill can hold at most 5 MB, so upload fewer at a time." : null;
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
