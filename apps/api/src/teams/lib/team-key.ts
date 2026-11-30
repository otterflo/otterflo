// Team keys: the prefix of a team's task IDs (MKT-12). 2–5 uppercase letters, unique in a
// workspace. Framework-free (relative imports only), so Better Auth's config can use it.

export const TEAM_KEY_PATTERN = '^[A-Z]{2,5}$';
export const TEAM_KEY_REGEX = new RegExp(TEAM_KEY_PATTERN);

/** The General team's key. */
export const GENERAL_TEAM_KEY = 'GEN';

/** Keys for common team names, where the first letters would read badly. */
const KNOWN_KEYS: Record<string, string> = {
  general: 'GEN',
  marketing: 'MKT',
  sales: 'SAL',
  development: 'DEV',
  engineering: 'ENG',
  operations: 'OPS',
  'customer data': 'DATA',
  'customer success': 'CS',
  'human resources': 'HR',
};

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** "Café & Co." → ["CAFE", "CO"]: words of ASCII letters, without accents. */
function words(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter(Boolean);
}

/** Keys to try for a team name, best first. */
export function teamKeyCandidates(name: string): string[] {
  const parts = words(name);
  const compact = parts.join('');
  const candidates: string[] = [];
  const known = KNOWN_KEYS[parts.join(' ').toLowerCase()];
  if (known) candidates.push(known);
  if (parts.length >= 2) candidates.push(parts.slice(0, 5).map((word) => word[0]).join(''));
  candidates.push(compact.slice(0, 3), compact.slice(0, 4), compact.slice(0, 5));

  // Then the first letters plus one more letter: MKTA, MKTB, …
  const bases = [...new Set([candidates[0] ?? '', compact.slice(0, 3), compact.slice(0, 2)])].filter(
    (base) => base.length >= 2 && base.length <= 4,
  );
  for (const base of bases) {
    for (const letter of LETTERS) candidates.push(base + letter);
  }
  for (const letter of LETTERS) candidates.push(`T${letter}`, `TM${letter}`);
  return [...new Set(candidates)].filter((key) => TEAM_KEY_REGEX.test(key));
}

/** The first key for `name` that `taken` doesn't hold (keys compare in upper case). */
export function deriveTeamKey(name: string, taken: Iterable<string> = []): string {
  const used = new Set([...taken].map((key) => key.toUpperCase()));
  for (const key of teamKeyCandidates(name)) {
    if (!used.has(key)) return key;
  }
  // Hundreds of teams with the same initials: fall back to random letters.
  for (;;) {
    const key = Array.from({ length: 5 }, () => LETTERS[Math.floor(Math.random() * 26)]).join('');
    if (!used.has(key)) return key;
  }
}
