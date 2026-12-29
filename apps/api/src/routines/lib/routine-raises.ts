// When an agent's change gives a routine more than people gave it (contracts/routines.md, "A
// routine's own rules"): a higher mode, budget or number of runs a day, or turning one on again that
// another person paused. A person is asked on a card, every time, whatever the tool's rule allows;
// giving it less, pausing it and anything else follow the tool's rule. Framework-free.
import { nameKey } from '../../common/lib/name-key.js';
import { clipText } from '../../common/lib/safe-text.js';
import type { CardText } from '../../mcp/lib/approval-text.js';
import { modeRank } from '../../runs/lib/run-modes.js';
import { MODE_NAMES, type RunMode } from '../../runs/lib/run-types.js';
import { dollars } from '../../spend/lib/budget-math.js';
import { plainLine } from './run-results.js';

export const RAISE_KINDS = ['mode', 'plan', 'cost', 'minutes', 'runs', 'resume'] as const;
export type RaiseKind = (typeof RAISE_KINDS)[number];

/** What a routine may use, with the workspace's own numbers where it has none. */
export interface Allowance {
  mode: RunMode;
  /** Its runs wait for a yes to their plan before they work. */
  planFirst: boolean;
  /** For one run, in US cents. */
  maxCostCents: number;
  maxMinutes: number;
  maxRunsPerDay: number;
}

/** One thing a change gives a routine more of, from what to what, in words; that its runs stop planning first; or that it turns it on again, and who paused it. */
export type Raise = { kind: Measured; from: string; to: string } | { kind: 'plan' } | { kind: 'resume'; pausedBy: string };
type Measured = Exclude<RaiseKind, 'plan' | 'resume'>;

export function raisesBetween(was: Allowance, now: Allowance): Raise[] {
  const raises: Raise[] = [];
  if (modeRank(now.mode) > modeRank(was.mode)) raises.push({ kind: 'mode', from: MODE_NAMES[was.mode], to: MODE_NAMES[now.mode] });
  if (was.planFirst && !now.planFirst) raises.push({ kind: 'plan' });
  if (now.maxCostCents > was.maxCostCents) raises.push({ kind: 'cost', from: dollars(was.maxCostCents), to: dollars(now.maxCostCents) });
  if (now.maxMinutes > was.maxMinutes) raises.push({ kind: 'minutes', from: String(was.maxMinutes), to: String(now.maxMinutes) });
  if (now.maxRunsPerDay > was.maxRunsPerDay) raises.push({ kind: 'runs', from: String(was.maxRunsPerDay), to: String(now.maxRunsPerDay) });
  return raises;
}

/** The least each of several routines may use, thing by thing: a new one of their name has to have no more than that. */
export const leastOf = (all: readonly Allowance[]): Allowance => ({
  mode: all.map(({ mode }) => mode).reduce((least, mode) => (modeRank(mode) < modeRank(least) ? mode : least)),
  planFirst: all.some(({ planFirst }) => planFirst),
  maxCostCents: Math.min(...all.map(({ maxCostCents }) => maxCostCents)),
  maxMinutes: Math.min(...all.map(({ maxMinutes }) => maxMinutes)),
  maxRunsPerDay: Math.min(...all.map(({ maxRunsPerDay }) => maxRunsPerDay)),
});

/** Whether two names read the same to a person: in any case, with any spaces, and without the characters nobody sees. */
export function readsTheSame(a: string, b: string): boolean {
  return asRead(a) === asRead(b);
}

const asRead = (name: string) =>
  nameKey(
    name
      .normalize('NFKC')
      // Marks that join or turn text, and fillers: they show nothing.
      .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
      // Two that show as a space and aren't one to `\s`: a control for a new line, and Braille's blank.
      .replace(/[\s\u0085\u2800]/gu, ' ')
      .replace(/\p{Cc}/gu, '')
      .replace(/ +/g, ' ')
      .trim(),
  );

const WORDS: Record<Measured, (from: string, to: string) => string> = {
  mode: (from, to) => `mode from ${from} to ${to}`,
  cost: (from, to) => `budget from ${from} to ${to} a run`,
  minutes: (from, to) => `time from ${from} to ${to} minutes a run`,
  runs: (from, to) => `runs a day from ${from} to ${to}`,
};

const listed = (items: readonly string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** "mode from Accept edits to Auto", "runs a day from 5 to 24". */
const measured = (raises: readonly Raise[]) => raises.flatMap((raise) => ('from' in raise ? [WORDS[raise.kind](raise.from, raise.to)] : []));
const has = (raises: readonly Raise[], kind: RaiseKind) => raises.some((raise) => raise.kind === kind);

/** "raise its mode from Accept edits to Auto and runs a day from 5 to 24, and resume it". */
function raiseWords(raises: readonly Raise[]): string {
  const more = listed(measured(raises));
  return [more && `raise its ${more}`, has(raises, 'plan') && 'let it work without a plan first', has(raises, 'resume') && 'resume it'].filter(Boolean).join(', and ');
}

/** The sizes of a card the MCP server makes (contracts/agent-runs.md, "Approvals"). */
const MAX_TITLE = 80;
const MAX_DETAILS = 240;
/** What an agent's name keeps, whatever else the card has to say. */
const MIN_AGENT = 8;

/** A routine's name between a card's quotes, which nothing in it ends. */
const named = (name: string, room: number) => `“${clipText((plainLine(name) ?? '').replace(/[“”]/g, '"'), room)}”`;

const pauserOf = (raises: readonly Raise[]) => {
  const resume = raises.find((raise) => raise.kind === 'resume');
  return resume ? (plainLine(resume.pausedBy) ?? 'Another person') : null;
};

/**
 * The agent's name, then what it wants and who paused the routine (`paused`: what is said of them),
 * then `extra` when there is room. The names give way to the words between them, which are always whole.
 */
function details(agentName: string, wants: string, raises: readonly Raise[], paused: string, extra = ''): string {
  const pauser = pauserOf(raises);
  const words = Array.from(`${wants}.${pauser ? `  ${paused}.` : ''}`).length;
  const rest = `${wants}.${pauser ? ` ${clipText(pauser, MAX_DETAILS - words - MIN_AGENT)} ${paused}.` : ''}`;
  const said = `${clipText(plainLine(agentName) ?? 'An agent', MAX_DETAILS - Array.from(rest).length)}${rest}`;
  return Array.from(said + extra).length <= MAX_DETAILS ? said + extra : said;
}

/**
 * update_routine's card when it raises something: which routine, and each thing from what to what.
 * `also`: what else the call changes ("instructions").
 */
export function raiseCard(agentName: string, routine: string, raises: readonly Raise[], also: readonly string[] = []): CardText {
  const title = (before: string, after = '') => `${before}${named(routine, MAX_TITLE - before.length - after.length - 2)}${after}`;
  return {
    title: !has(raises, 'resume') ? title('Raise the limits of ') : raises.length > 1 ? title('Resume ', ' with higher limits') : title('Resume '),
    details: details(agentName, ` wants to ${raiseWords(raises)}`, raises, 'paused it', also.length ? ` It also changes its ${listed(also)}.` : ''),
  };
}

/** "with more: runs a day from 5 to 24 and no plan first", of another routine of a name; empty with no more. */
function withMore(raises: readonly Raise[]): string {
  const more = [...measured(raises), ...(has(raises, 'plan') ? ['no plan first'] : [])];
  return more.length ? ` with ${measured(raises).length ? 'more: ' : ''}${listed(more)}` : '';
}

/** create_routine's card when there are routines with that name already, `there` of them: one has less, or another person paused one. */
export function secondCard(agentName: string, routine: string, raises: readonly Raise[], there = 1): CardText {
  const before = 'Make another ';
  return {
    title: `${before}${named(routine, MAX_TITLE - before.length - 2)}`,
    details: details(agentName, ` wants ${there > 1 ? 'another' : 'a second'} one${withMore(raises)}`, raises, there > 1 ? 'paused one of the others' : 'paused the first'),
  };
}

/** What the agent hears when its change would raise something nobody was asked about: the routine changed since. */
export function unaskedRaise(raises: readonly Raise[]): string {
  return `This routine changed meanwhile: now this would also ${raiseWords(raises)}, and nobody was asked about that. Call update_routine again to ask.`;
}

/** The same for a new routine: one of its name came, got less or was paused by someone since. */
export function unaskedSecond(raises: readonly Raise[]): string {
  const paused = has(raises, 'resume') ? ', which another person paused' : '';
  return `There is a routine with this name by now${paused}, and nobody was asked about another one${withMore(raises)}. Call create_routine again to ask.`;
}
