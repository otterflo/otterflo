import type { MapCounts, MapFolder } from "./api";

/*
 * The words of the map page (W116): a folder's line from its own note, its count, who it's for,
 * and the short preview of what every agent reads first. Plain functions over the API's map, so
 * the page and its tests agree.
 */

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** Markdown out of a note line: list and quote marks, emphasis, code and links as their text. */
function plainText(line: string): string {
  return line
    .replace(/^\s*(?:[-*+]\s+|>\s*|\d+[.)]\s+)/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|_|`)(.+?)\1/g, "$2")
    .trim();
}

const TYPE_WORDS: Array<[keyof MapCounts, string, string]> = [
  ["documents", "document", "documents"],
  ["tasks", "task", "tasks"],
  ["code", "code file", "code files"],
  ["data", "data file", "data files"],
  ["images", "image", "images"],
  ["media", "media file", "media files"],
  ["designs", "design", "designs"],
];

/**
 * The line under a folder's name: the first line of its own note that isn't a heading, as plain
 * text ("Each line comes from the folder's own note"). Without a note, what is in it.
 */
export function folderLine(folder: Pick<MapFolder, "name" | "note" | "counts">): string {
  const lines = (folder.note?.lines ?? []).map((line) => line.trim()).filter(Boolean);
  const prose = lines.find((line) => !line.startsWith("#") && !/^[-=*_]{3,}$/.test(line));
  if (prose) return plainText(prose);
  // Only headings: the first one that says more than the folder's name.
  const heading = lines.map((line) => plainText(line.replace(/^#+\s*/, ""))).find((text) => text && text.toLowerCase() !== folder.name.toLowerCase());
  if (heading) return heading;
  const parts = TYPE_WORDS.filter(([key]) => folder.counts[key] > 0).map(([key, one, many]) => plural(folder.counts[key], one, many));
  if (parts.length) return parts.slice(0, 3).join(", ");
  return folder.counts.files === 0 && folder.counts.folders === 0 ? "Empty" : plural(folder.counts.files, "file");
}

/** Repository folders right under a folder. */
export const reposIn = (folder: Pick<MapFolder, "children">) => (folder.children ?? []).filter((child) => child.kind === "repo");

/** The count at the right of a team folder: its repositories, else its databases, else its files. */
export function countLabel(folder: Pick<MapFolder, "children" | "databases" | "counts">): string {
  const repos = reposIn(folder).length;
  if (repos > 0) return plural(repos, "repo");
  if (folder.databases.length > 0) return plural(folder.databases.length, "database");
  return plural(folder.counts.files, "file");
}

/** The count at the right of a folder inside a team folder: a tasks folder's tasks, else its files. */
export function subCountLabel(folder: Pick<MapFolder, "name" | "counts">): string {
  if (folder.name.toLowerCase() === "tasks" && folder.counts.tasks > 0) return plural(folder.counts.tasks, "task");
  return plural(folder.counts.files, "file");
}

/**
 * Who a team folder is for: everyone for General, a head count for a small team (four people or
 * fewer, as on the board), else the team's name.
 */
export function audienceLabel(team: { name: string; isGeneral: boolean; memberCount: number } | null | undefined): string | null {
  if (!team) return null;
  if (team.isGeneral) return "Everyone";
  if (team.memberCount > 0 && team.memberCount <= 4) return plural(team.memberCount, "person", "people");
  return team.name;
}

/** Team folders in the explorer's order: General first, then the teams' order. */
export function inTeamOrder<T extends Pick<MapFolder, "team">>(folders: readonly T[], teamOrder: readonly string[]): T[] {
  const rank = (folder: T) => {
    const at = folder.team ? teamOrder.indexOf(folder.team.id) : -1;
    return at === -1 ? Number.MAX_SAFE_INTEGER : at;
  };
  return [...folders].sort((a, b) => rank(a) - rank(b));
}

/** Whether a team folder opens on the page: one that holds repositories shows them. */
export const opensByDefault = (folder: Pick<MapFolder, "children">) => reposIn(folder).length > 0;

/** Small words a cut phrase never ends on. */
const SMALL_WORDS = new Set(["a", "an", "and", "the", "of", "for", "to", "in", "on", "from", "with", "by", "or"]);

/**
 * A note line made short for the preview: whole phrases up to `max` characters, then as much of
 * the next phrase as fits without ending on a small word; lower case first.
 */
export function shortLine(text: string, max = 23): string {
  const parts = text.split(/,\s*|\s+and\s+/).map((part) => part.trim()).filter(Boolean);
  let out = parts[0] ?? "";
  for (const part of parts.slice(1)) {
    if (`${out}, ${part}`.length <= max) {
      out = `${out}, ${part}`;
      continue;
    }
    const words = part.split(/\s+/);
    for (let count = words.length - 1; count > 0; count--) {
      const piece = words.slice(0, count);
      if (SMALL_WORDS.has(piece.at(-1)!.toLowerCase())) continue;
      if (`${out}, ${piece.join(" ")}`.length <= max) {
        out = `${out}, ${piece.join(" ")}`;
        break;
      }
    }
    break;
  }
  if (out.length > max) out = out.slice(0, max).replace(/\s+\S*$/, "") || out.slice(0, max);
  // "Handbook" reads "handbook"; "API" stays as it is.
  return /^[A-Z][a-z]/.test(out) ? out.charAt(0).toLowerCase() + out.slice(1) : out;
}

/** The preview fits about 41 monospaced characters a line in its 300px card. */
const PREVIEW_CHARS = 41;
/** Where a line's words start: its indent and a 16-character name column. */
const leadWidth = (depth: number) => depth * 2 + 16;

/** One line of the preview of what agents read: a folder and a few words, colored by what it is. */
export interface PreviewLine {
  depth: number;
  name: string;
  detail: string;
  tone: "plain" | "repo" | "database";
}

/** What a folder says in the preview: a repository's name and branch, a database, else its line. */
function previewDetail(folder: MapFolder, depth: number): Pick<PreviewLine, "detail" | "tone"> {
  if (folder.repo) return { detail: `repo ${folder.repo.repo}${folder.repo.defaultBranch ? `, ${folder.repo.defaultBranch}` : ""}`, tone: "repo" };
  if (folder.databases.length === 1) return { detail: "database, read-only", tone: "database" };
  if (folder.databases.length > 1) return { detail: `${folder.databases.length} databases, read-only`, tone: "database" };
  // A team folder whose folders are listed under it says nothing itself, as on the board.
  return { detail: folder.note ? shortLine(folderLine(folder), PREVIEW_CHARS - leadWidth(depth)) : "", tone: "plain" };
}

/**
 * The preview of what every agent reads first (W116): the team folders, and the folders of the
 * ones open on the page, each with a few words. The real map agents read is the API's inline map.
 */
export function agentPreview(folders: readonly MapFolder[], isOpen: (folder: MapFolder) => boolean): PreviewLine[] {
  const lines: PreviewLine[] = [];
  for (const folder of folders) {
    const open = isOpen(folder) && (folder.children?.length ?? 0) > 0;
    lines.push({ depth: 1, name: `${folder.name}/`, ...(open ? { detail: "", tone: "plain" as const } : previewDetail(folder, 1)) });
    if (open) for (const child of folder.children ?? []) lines.push({ depth: 2, name: `${child.name}/`, ...previewDetail(child, 2) });
  }
  return lines;
}

/** A preview line as monospaced text: indented by its depth, its name in a 16-character column. */
export function previewText(line: PreviewLine): { lead: string; detail: string } {
  const name = line.name.padEnd(Math.max(leadWidth(0), line.name.length + 2));
  return { lead: `${"  ".repeat(line.depth)}${line.detail ? name : line.name}`, detail: line.detail };
}
