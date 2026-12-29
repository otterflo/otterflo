import { TEAM_COLORS, type TeamColor } from "@otterflo/ui/lib/team-colors";

/**
 * The rules of the team form (W10): names are folder names, keys are the prefix of the team's
 * task IDs (MKT in MKT-12). They mirror the API's checks (apps/api/src/teams), so most mistakes
 * show before the request; the API still has the last word (a key another team took answers 409).
 */

/** No "/", "\" or control characters, and not "." or "..", like any folder name. */
const TEAM_NAME = /^(?!\.{1,2}$)[^/\\\u0000-\u001f\u007f]+$/;

/** 2–5 letters, written in upper case. */
export const TEAM_KEY = /^[A-Z]{2,5}$/;

export function teamNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Name the team.";
  if (trimmed.length > 64) return "Keep it to 64 characters.";
  if (!TEAM_NAME.test(trimmed)) return "A team name can't contain / or \\.";
  return null;
}

/** People type keys in any case; the API reads "mkt" as "MKT". */
export function normalizeTeamKey(value: string): string {
  return value.trim().toUpperCase();
}

export function teamKeyProblem(key: string): string | null {
  if (!TEAM_KEY.test(normalizeTeamKey(key))) return "Use 2 to 5 letters, such as MKT.";
  return null;
}

/** The color of a new team folder: the next one no other uses yet. It gives the folder its look when nothing else does (features/icons/team-look.ts). */
export function nextTeamColor(teams: readonly { color: TeamColor }[]): TeamColor {
  const used = new Set(teams.map((team) => team.color));
  return TEAM_COLORS.find((color) => !used.has(color)) ?? TEAM_COLORS[teams.length % TEAM_COLORS.length]!;
}

/** Keys for common team names, where the first letters would read badly (apps/api/src/teams/lib/team-key.ts). */
const KNOWN_KEYS: Record<string, string> = {
  general: "GEN",
  marketing: "MKT",
  sales: "SAL",
  development: "DEV",
  engineering: "ENG",
  operations: "OPS",
  "customer data": "DATA",
  "customer success": "CS",
  "human resources": "HR",
};

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function words(name: string): string[] {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter(Boolean);
}

/**
 * The key the API gives a new team when none is typed, shown as the field's placeholder. The
 * same steps as the API's `deriveTeamKey`; empty when the name has no letters to make one from.
 */
export function suggestTeamKey(name: string, taken: Iterable<string> = []): string {
  const used = new Set([...taken].map((key) => key.toUpperCase()));
  const parts = words(name);
  if (parts.length === 0) return "";
  const compact = parts.join("");
  const candidates: string[] = [];
  const known = KNOWN_KEYS[parts.join(" ").toLowerCase()];
  if (known) candidates.push(known);
  if (parts.length >= 2) candidates.push(parts.slice(0, 5).map((word) => word[0]).join(""));
  candidates.push(compact.slice(0, 3), compact.slice(0, 4), compact.slice(0, 5));
  const bases = [...new Set([candidates[0] ?? "", compact.slice(0, 3), compact.slice(0, 2)])].filter(
    (base) => base.length >= 2 && base.length <= 4,
  );
  for (const base of bases) {
    for (const letter of LETTERS) candidates.push(base + letter);
  }
  for (const letter of LETTERS) candidates.push(`T${letter}`, `TM${letter}`);
  return candidates.find((key) => TEAM_KEY.test(key) && !used.has(key)) ?? "";
}
