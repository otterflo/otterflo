import { canPick, effectiveRule, ruleWords, type HeldRule } from "@otterflo/ui/lib/rule-words";
import { byOf, type EntryBy } from "@/features/changes/change-entries";
import type { ThingChange } from "@/features/changes/thing-history";
import { lastChangeLabel } from "@/features/changes/use-last-change";
import { firstName } from "@/features/chats/format";
import { isLooser, kindsOf, type KindCan, type RuleChange, type ToolCan } from "./abilities";
import type { Account, LatelyItem, Rule, RuleChangeLine } from "./types";

/*
 * What changed about the rules of an app's account, or of a custom plugin, and by whom (contracts/plugins.md,
 * "What changed"): the bar and "was Ask first" beside a rule, and the lines of its History. The server sends
 * the newest 20 changed rules. Plain functions, tested on their own.
 */

const DAY = 24 * 60 * 60_000;
/** As many changed rules as an answer holds. With that many, the oldest save may be only partly here. */
const MOST_LINES = 20;

export interface MarkOptions {
  /** `at` of the save that is picked in History: its rules are marked and no others. */
  picked?: string | null;
  viewerId: string;
  now: Date;
}

export interface RuleMark {
  /** Who changed it and when, for the bar: "Changed by Riley Moore at 8:49 AM". */
  label: string;
  /** The rule it had before, while it still has the one it got. */
  was?: Rule;
  /** What a picked save did, where the rule is another one by now: "Ask first → Always allow". */
  note?: string;
}

/** The bar's words. An agent changes a rule for a person, and one that lets agents do more only once that person said yes. */
export function changeLabel(line: Pick<RuleChangeLine, "by" | "agent" | "policy" | "at" | "from" | "to">, viewerId: string, now: Date): string {
  const whom = line.by && (line.by.userId === viewerId ? "you" : line.by.name.trim());
  const name = line.agent ? (whom ? `an agent for ${whom}` : "an agent") : (whom ?? "");
  const said = lastChangeLabel({ by: { userId: line.by?.userId ?? "", name: line.policy ? `${name || "someone"} for the whole workspace` : name }, at: line.at }, now);
  if (!line.agent || !whom || !isLooser(line.from, line.to)) return said;
  return `${said}. ${whom === "you" ? "You" : firstName(whom)} said yes.`;
}

/** The newest change of those that `isAbout` a row, or the picked save's. In one save a tool's own line says more than its kind's when `toolFirst`. */
function newest(lines: readonly RuleChangeLine[], isAbout: (line: RuleChangeLine) => boolean, picked: string | null | undefined, toolFirst: boolean): RuleChangeLine | null {
  const about = lines.filter((line) => (!picked || line.at === picked) && isAbout(line)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const last = about[0];
  if (!last) return null;
  return about.find((line) => line.at === last.at && Boolean(line.api) === toolFirst) ?? last;
}

function markOf(line: RuleChangeLine | null, rule: Rule, part: boolean, { picked, viewerId, now }: MarkOptions): RuleMark | null {
  if (!line) return null;
  if (!picked) {
    // What the reader did by hand they know. And after a day a rule is simply the rule.
    const isOwn = line.by?.userId === viewerId && !line.agent && !line.policy;
    if (isOwn || now.getTime() - Date.parse(line.at) >= DAY) return null;
  }
  const label = changeLabel(line, viewerId, now);
  if (part) return { label: `${line.label}: ${label}` };
  if (line.to === rule) return { label, was: line.from };
  return picked ? { label, note: `${ruleWords(line.from).label} → ${ruleWords(line.to).label}` } : null;
}

/** The mark of a tool's row. A tool without a rule of its own changed with its kind of action. */
export function toolMark(tool: Pick<ToolCan, "api" | "ability" | "rule" | "own" | "held">, lines: readonly RuleChangeLine[], options: MarkOptions): RuleMark | null {
  const line = newest(lines, (each) => (each.api ? each.api === tool.api : each.ability === tool.ability && !tool.own), options.picked, true);
  return markOf(line, effectiveRule(tool.rule, tool.held), false, options);
}

/** The mark of a kind of action's row: its own last change, else that of one of its tools, which the bar then names. */
export function kindMark(kind: KindCan, lines: readonly RuleChangeLine[], options: MarkOptions): RuleMark | null {
  const rule = effectiveRule(kind.rule, kind.held);
  const isTool = (line: RuleChangeLine) => Boolean(line.api) && kind.tools.some((tool) => tool.api === line.api);
  const alone = kind.tools.length === 1;
  const whole = newest(lines, (line) => (line.api ? alone && isTool(line) : line.ability === kind.id), options.picked, alone);
  return markOf(whole, rule, false, options) ?? markOf(newest(lines, isTool, options.picked, true), rule, !alone, options);
}

// Its History ------------------------------------------------------------------------------------------

export interface AccountEntry extends ThingChange {
  /** The rules that one save changed. Empty for what an agent did with the account. */
  rules: readonly RuleChangeLine[];
  /** What an agent did with it. */
  use: LatelyItem | null;
}

/** An agent whose name nobody kept. It has the plain face. */
const SOME_AGENT = { id: "agent", name: "An agent" };

function byOfRule(line: Pick<RuleChangeLine, "by" | "agent" | "policy">, me: string): EntryBy {
  const by = byOf(line.by ?? { userId: null, name: "" }, line.agent ? SOME_AGENT : null, null, me);
  return line.policy ? { ...by, text: `${by.text}, for the whole workspace` } : by;
}

/** Who did it and where: "Otterflo, for you · Renewals this month". A routine is its own name. */
function byOfUse({ agent, person, where }: LatelyItem, me: string): EntryBy {
  const by = byOf(person, agent, where?.kind === "routine" ? { id: where.routineId, name: where.name } : null, me);
  const place = where?.kind === "chat" ? where.title : where?.kind === "task" ? (where.title ?? where.taskId) : null;
  return place ? { ...by, text: `${by.text} · ${place}` } : by;
}

function rulesEntry(at: string, rules: RuleChangeLine[], partly: boolean, me: string): AccountEntry {
  const first = rules[0]!;
  const title = rules.length === 1 ? first.label : partly ? "Rules changed" : `${rules.length} rules changed`;
  return { key: rulesKey(at), at, by: byOfRule(first, me), title, rules, use: null };
}

/** The key of a save in the History, to open it there. */
export const rulesKey = (at: string) => `rules:${at}`;

/**
 * An account's History, the newest first: what agents did with it, and the changes of its rules in between.
 * While `older` uses are still to be read, rules that changed before the oldest one here wait for them.
 */
export function accountEntries({ lines, uses, older }: { lines: readonly RuleChangeLine[]; uses: readonly LatelyItem[]; older: boolean }, me: string): AccountEntry[] {
  const saves = new Map<string, RuleChangeLine[]>();
  for (const line of lines) saves.set(line.at, [...(saves.get(line.at) ?? []), line]);
  const oldestUse = older ? uses.at(-1)?.at : undefined;
  const oldestSave = lines.at(-1)?.at;
  const isHere = (at: string) => oldestUse === undefined || Date.parse(at) >= Date.parse(oldestUse);
  return [
    ...[...saves].filter(([at]) => isHere(at)).map(([at, rules]) => rulesEntry(at, rules, lines.length >= MOST_LINES && at === oldestSave, me)),
    ...uses.map((use): AccountEntry => ({ key: `use:${use.id}`, at: use.at, by: byOfUse(use, me), title: use.summary, rules: [], use })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/**
 * The rule that a tool had of its own right before a save, as far as the lines tell. When the save made it the
 * rule of its kind of action too, the tool followed from then on, and no line says so: nothing changed for it.
 */
function ownBefore(tool: Pick<ToolCan, "api" | "ability">, lines: readonly RuleChangeLine[], at: string): Rule | null {
  let own: Rule | null = null;
  let kind: Rule | null = null;
  const before = lines.filter((line) => !line.policy && Date.parse(line.at) < Date.parse(at) && (line.api ? line.api === tool.api : line.ability === tool.ability));
  // The oldest first, and in one save the kind's before its tools'.
  for (const line of before.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || kindsFirst(a, b))) {
    if (line.api) own = line.to === kind ? null : line.to;
    else {
      if (own === line.from || own === line.to) own = null;
      kind = line.to;
    }
  }
  return own;
}

const kindsFirst = (a: RuleChangeLine, b: RuleChangeLine) => Number(Boolean(a.api)) - Number(Boolean(b.api));

/**
 * What puts the rules of a save back as they were. Null where that can't be: one of them is another rule by
 * now, the workspace set it for everyone, or doesn't allow what it was.
 */
export function undoRules(rules: readonly RuleChangeLine[], account: Pick<Account, "abilities" | "apis" | "ruleChanges">): RuleChange[] | null {
  const kinds = kindsOf(account);
  const changes: RuleChange[] = [];
  const kept: RuleChange[] = [];
  const back = (line: RuleChangeLine, row: { rule: Rule; takes: readonly Rule[]; held: HeldRule | null }) =>
    !line.policy && effectiveRule(row.rule, row.held) === line.to && row.takes.includes(line.from) && canPick(line.from, row.held);
  // The kinds first: a kind's rule takes its tools along, and a tool's own comes after it.
  for (const line of [...rules].sort(kindsFirst)) {
    const kind = line.api ? kinds.find((each) => each.tools.some((tool) => tool.api === line.api)) : kinds.find((each) => each.id === line.ability);
    const row = line.api ? kind?.tools.find((tool) => tool.api === line.api) : kind;
    if (!kind || !row || !back(line, row)) return null;
    changes.push({ id: kind.id, rule: line.from, ...(line.api ? { api: line.api } : {}) });
    if (line.api) continue;
    for (const tool of kind.tools)
      if (!tool.own && canPick(line.to, tool.held) && !rules.some((each) => each.api === tool.api) && ownBefore(tool, account.ruleChanges ?? [], line.at) === line.to) kept.push({ id: kind.id, rule: line.to, api: tool.api });
  }
  return changes.length ? [...changes, ...kept] : null;
}
