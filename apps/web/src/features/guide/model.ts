/*
 * The Guide's words and rules as plain functions (Paper "Guide to Acme Studio", 3R5Y-0): which
 * teamspaces show, what a suggestion's banner says, who edited a part last, and a part's text as
 * the Guide shows it. The instructions themselves are contracts/agents-anywhere.md, "Instructions".
 */
import type { Team } from "@/lib/api/types";
import { timeAgo } from "@/features/chats/format";
import { authorLine, diffRows, within } from "@/features/instructions/model";
import type { InstructionAuthor, InstructionsRequest } from "@/features/instructions/types";

/** The teamspaces whose notes the Guide shows: the ones the person is in, General first, then the API's order. */
export function guideTeams(teams: readonly Team[]): Team[] {
  return teams.filter((team) => team.isMember).sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral));
}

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

/** "For everyone · Sam Taylor edited Dec 2"; who it is for alone before anyone wrote any. */
export function editedLine(audience: string, author: Pick<InstructionAuthor, "name" | "agent" | "device"> | null, at: string | null, now: Date = new Date()): string {
  if (!author || !at) return audience;
  return `${audience} · ${authorLine(author)} edited ${within(timeAgo(at, now))}`;
}

/**
 * A teamspace's notes as its card shows them: its `AGENTS.md` without a first heading that only
 * repeats the teamspace's name (the card shows the name already).
 */
export function teamNotesBody(text: string, teamName: string): string {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const first = lines.findIndex((line) => line.trim() !== "");
  if (first === -1) return "";
  const heading = /^#\s+(.*)$/.exec(lines[first]!.trim());
  if (heading && heading[1]!.trim().toLowerCase() === teamName.trim().toLowerCase()) lines.splice(first, 1);
  return lines.join("\n").trim();
}

/** A new `AGENTS.md`: the teamspace's name as its heading, then what the person wrote. */
export function newTeamNotes(teamName: string, body: string): string {
  return `# ${teamName}\n\n${body.trim()}\n`;
}

/**
 * The file's text after an edit on the card: the heading the card hid put back in front, so
 * editing on the Guide never drops it.
 */
export function savedTeamNotes(original: string, teamName: string, body: string): string {
  const shown = teamNotesBody(original, teamName);
  const trimmed = original.replace(/^﻿/, "").trim();
  if (shown === trimmed) return `${body.trim()}\n`;
  return `# ${teamName}\n\n${body.trim()}\n`;
}
