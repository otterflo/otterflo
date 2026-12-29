/*
 * The Guide's words and rules as plain functions: what a suggestion says, how many notes a folder has,
 * and its AGENTS.md as the Guide shows and saves it. The instructions themselves are
 * contracts/agents-anywhere.md, "Instructions".
 */
import { diffRows } from "@/features/instructions/model";
import type { InstructionsRequest } from "@/features/instructions/types";
import { factDay } from "@/features/memory/rows";
import { sourceWord } from "@/features/skills/model";
import type { Skill, SkillSource } from "@/features/skills/types";
import { firstName } from "@/lib/storage/authors";

/** The suggestions a banner offers: requests the person may answer that still wait. */
export function guideSuggestions(items: readonly InstructionsRequest[]): InstructionsRequest[] {
  return items
    .filter((item) => item.kind === "instructions_request" && item.status === "pending")
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** What the change does: only adds lines, or changes what is there. */
export function suggestionAdds(diff: string): boolean {
  const rows = diffRows(diff);
  return rows.some((row) => row.kind === "added") && !rows.some((row) => row.kind === "removed");
}

/** "Otterflo suggests adding to Fernway", "Sam Taylor suggests a change to How we work". */
export function suggestionTitle(item: Pick<InstructionsRequest, "asker" | "scope" | "team" | "diff">): string {
  const who = item.asker.agent?.name ?? item.asker.person.name;
  const where = item.scope === "team" ? (item.team?.name ?? "a team folder") : "How we work";
  return suggestionAdds(item.diff) ? `${who} suggests adding to ${where}` : `${who} suggests a change to ${where}`;
}

/** A line of Markdown as words: no bullet, number, heading or quote marks, no emphasis. */
function plainLine(line: string): string {
  return line
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*>\s?/, "")
    .replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "")
    .replace(/(\*\*|__|`)/g, "")
    .trim();
}

/**
 * What the banner quotes: the lines the change adds, as words, at most `max` characters; the
 * asker's reason when it adds none.
 */
export function suggestionQuote(item: Pick<InstructionsRequest, "diff" | "reason">, max = 160): string {
  const added = diffRows(item.diff)
    .flatMap((row) => (row.kind === "added" ? [plainLine(row.text)] : []))
    .filter(Boolean)
    .join(" ");
  const text = added || item.reason.trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Where a file repeats the team folder's name in its first heading, which the page around it says already. -1: it doesn't. */
function ownHeadingAt(lines: readonly string[], teamName: string): number {
  const first = lines.findIndex((line) => line.trim() !== "");
  const heading = /^#\s+(.*)$/.exec(lines[first]?.trim() ?? "");
  return heading && heading[1]!.trim().toLowerCase() === teamName.trim().toLowerCase() ? first : -1;
}

const linesOf = (text: string) => text.replace(/^\uFEFF/, "").split(/\r?\n/);

/** A team folder's notes to read: its `AGENTS.md`, with that heading's line empty, so every other line keeps its number. */
export function teamNotesShown(text: string, teamName: string): string {
  const lines = linesOf(text);
  const heading = ownHeadingAt(lines, teamName);
  return lines.map((line, index) => (index === heading ? "" : line)).join("\n");
}

/** The same to edit: without that heading. */
export const teamNotesBody = (text: string, teamName: string): string => teamNotesShown(text, teamName).trim();

/** A new `AGENTS.md`: the teamspace's name as its heading, then what the person wrote. */
export function newTeamNotes(teamName: string, body: string): string {
  return `# ${teamName}\n\n${body.trim()}\n`;
}

/** The file's text after an edit on the Guide, with the heading it hid back in front, so editing there never drops it. */
export function savedTeamNotes(original: string, teamName: string, body: string): string {
  return ownHeadingAt(linesOf(original), teamName) === -1 ? `${body.trim()}\n` : newTeamNotes(teamName, body);
}

/** How much is written down for a team folder: its own notes are one, and so is each thing agents remember there. Null for none. */
export function notesLabel(hasFile: boolean, memories: number): string | null {
  const count = Number(hasFile) + memories;
  return count === 0 ? null : `${count.toLocaleString("en-US")} ${count === 1 ? "note" : "notes"}`;
}

/** The day a skill is from, for its row: when it changed last. */
export const skillDay = ({ updatedAt }: Pick<Skill, "updatedAt">): string => factDay({ savedAt: updatedAt, since: "" });

export const skillsNewestFirst = <Each extends Pick<Skill, "updatedAt">>(skills: readonly Each[]): Each[] => [...skills].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

/** Whom a skill is from, for its row: a person's first name, an agent's with whom it worked for, or where it was brought in from. */
export const skillWho = (source: SkillSource): string => (source.kind === "person" && source.by && !source.by.agent ? firstName(source.by.name) : sourceWord(source));
