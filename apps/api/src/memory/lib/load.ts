// What a run loads at its start (contracts/memory.md, "Run start"): the facts of its scopes,
// ranked for its task and kept within a budget, as the "What Otterflo remembers" section of its
// AGENTS.md (and the built-in agent's guide). Framework-free.
import { FACT_LOAD_CHARS, MEMORY_LOAD_CHARS, SCOPE_MIN_SHARE } from './memory-limits.js';

export type MemoryScope = 'workspace' | 'team' | 'project' | 'personal';

/** A current fact that may load. */
export interface LoadFact {
  id: string;
  text: string;
  /** `YYYY-MM-DD`. */
  since: string;
  /** Someone confirmed it (`confirmedBy` isn't empty). */
  confirmed: boolean;
  /** Its file, as the groups name it. */
  fileKey: string;
  scope: MemoryScope;
  /** `ts_rank_cd` of its text against the run's words; 0 when nothing matches. */
  match: number;
}

/** A file's heading in the section: "Fernway", "Fernway · Spring launch", "Acme Studio", "Just for you". */
export interface LoadGroup {
  fileKey: string;
  heading: string;
  scope: MemoryScope;
}

export interface Picked {
  facts: Array<LoadFact & { score: number }>;
  /** Facts in the run's scopes that didn't fit. */
  left: number;
  /** The characters the picked facts' lines take. */
  chars: number;
}

const WEIGHTS = { match: 0.55, recent: 0.25, confirmed: 0.2 } as const;
/** Days for `recent` to halve. */
const HALF_LIFE_DAYS = 60;
const DAY_MS = 86_400_000;
/** Ties: the narrower scope first. */
const SCOPE_ORDER: Record<MemoryScope, number> = { project: 0, team: 1, personal: 2, workspace: 3 };

const sinceMs = (since: string): number | null => {
  const ms = Date.parse(`${since}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
};

/** 0.5 ^ (days since `since` ÷ 60); 0 for a date that can't be read. */
function recency(since: string, today: Date): number {
  const ms = sinceMs(since);
  if (ms === null) return 0;
  const days = Math.max(0, (today.getTime() - ms) / DAY_MS);
  return 0.5 ** (days / HALF_LIFE_DAYS);
}

/**
 * Each fact's score, best first: 0.55 × its match over the best match (0 when nothing matches),
 * 0.25 × 0.5 ^ (days since ÷ 60), 0.20 when someone confirmed it. Ties: the narrower scope
 * (project, teamspace, personal, workspace), then the newer `since`, then the id.
 */
export function scoreFacts(facts: LoadFact[], today: Date): Array<LoadFact & { score: number }> {
  const best = facts.reduce((max, fact) => Math.max(max, fact.match > 0 ? fact.match : 0), 0);
  return facts
    .map((fact) => ({
      ...fact,
      score: WEIGHTS.match * (best > 0 && fact.match > 0 ? fact.match / best : 0) + WEIGHTS.recent * recency(fact.since, today) + WEIGHTS.confirmed * (fact.confirmed ? 1 : 0),
    }))
    .sort((a, b) => b.score - a.score || SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope] || b.since.localeCompare(a.since) || a.id.localeCompare(b.id));
}

/** A fact's text as it loads: one line, at most FACT_LOAD_CHARS. */
function loadText(text: string): string {
  const line = text.replace(/\s*[\r\n]+\s*/g, ' ').trim();
  return line.length <= FACT_LOAD_CHARS ? line : `${line.slice(0, FACT_LOAD_CHARS - 1).trimEnd()}…`;
}

/** `- Launch day is December 29, 2026. (since 2026-12-08, confirmed) [m_7q2x9k4d1w]` */
export function memoryLine(fact: LoadFact): string {
  return `- ${loadText(fact.text)} (since ${fact.since}${fact.confirmed ? ', confirmed' : ''}) [${fact.id}]`;
}

/** What a fact's line costs in the budget, its newline included. */
const cost = (fact: LoadFact) => memoryLine(fact).length + 1;

/**
 * The facts that load: all of them when they fit the budget; otherwise each scope that has facts
 * first gets up to 15% of the budget for its best facts (so one busy project can't crowd out the
 * person's own preferences), and the rest goes by score. Best first.
 */
export function pickWithinBudget(facts: LoadFact[], today: Date, budgetChars: number = MEMORY_LOAD_CHARS): Picked {
  const scored = scoreFacts(
    facts.map((fact) => ({ ...fact, text: loadText(fact.text) })),
    today,
  );
  const total = scored.reduce((sum, fact) => sum + cost(fact), 0);
  if (total <= budgetChars) return { facts: scored, left: 0, chars: total };

  const chosen = new Set<LoadFact & { score: number }>();
  let used = 0;
  const share = Math.floor(budgetChars * SCOPE_MIN_SHARE);
  const scopes = [...new Set(scored.map((fact) => fact.scope))];
  for (const scope of scopes) {
    let own = 0;
    for (const fact of scored) {
      if (fact.scope !== scope) continue;
      const size = cost(fact);
      if (own + size > share || used + size > budgetChars) continue;
      chosen.add(fact);
      own += size;
      used += size;
    }
  }
  for (const fact of scored) {
    if (chosen.has(fact)) continue;
    const size = cost(fact);
    if (used + size > budgetChars) continue;
    chosen.add(fact);
    used += size;
  }
  const picked = scored.filter((fact) => chosen.has(fact));
  return { facts: picked, left: scored.length - picked.length, chars: used };
}

export const MEMORY_SECTION_INTRO =
  'Facts from earlier work, picked for this task. Each says since when it has been true. The instructions above win when they disagree. ' +
  'For more, or for what used to be true, use recall; to save something new, use remember. Never edit a MEMORY.md file.';

/**
 * The section: its intro, then each group that has picked facts, in the order given, its facts
 * newest first, and how many more didn't fit. Null when nothing was picked.
 */
export function renderMemorySection(groups: LoadGroup[], picked: Picked): string | null {
  if (!picked.facts.length) return null;
  const parts = ['## What Otterflo remembers', MEMORY_SECTION_INTRO];
  for (const group of groups) {
    const facts = picked.facts
      .filter((fact) => fact.fileKey === group.fileKey)
      .sort((a, b) => b.since.localeCompare(a.since) || b.score - a.score || a.id.localeCompare(b.id));
    if (!facts.length) continue;
    parts.push(`### ${group.heading}\n${facts.map(memoryLine).join('\n')}`);
  }
  if (parts.length === 2) return null;
  if (picked.left > 0) parts.push(`${picked.left} more in these places: recall finds them.`);
  return `${parts.join('\n\n')}\n`;
}
