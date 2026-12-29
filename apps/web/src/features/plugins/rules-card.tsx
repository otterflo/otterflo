import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { RulePicker, RuleRow } from "@otterflo/ui/components/rule-picker";
import { effectiveRule, ruleWords, type HeldRule, type Rule } from "@otterflo/ui/lib/rule-words";
import { usePointedAt, type About } from "@/features/chats/beside/about";
import { bringChat } from "@/features/chats/beside/moves";
import { plural } from "@/features/chats/format";
import { useNow } from "@/features/chats/use-now";
import { workspaceRule } from "@/features/settings/agent-rules";
import { toolRulesQuery, type ToolRules } from "@/features/settings/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { kindsOf, RULES, sectionRule, setAll, toolsByEffect, type RuleChange, type ToolCan } from "./abilities";
import { kindMark, toolMark, type RuleMark } from "./rule-changes";
import type { Account } from "./types";

/*
 * "What agents can do" with an app's account or a custom plugin: a row for each kind of action with its rule,
 * and "See all" for every tool. The words and the control for a rule are the shared ones (`RuleRow`,
 * `RulePicker`), so a rule says the same everywhere.
 */

/** The quiet word at the right of a section: "See all", "Show less". */
export function SectionWord(props: React.ComponentProps<typeof Button>) {
  return <Button variant="ghost" size="sm" className="-mr-1.5 px-1.5 text-xs font-normal text-muted-foreground" {...props} />;
}

/** One thing an agent can do, with its rule. */
export interface CanRow {
  /** A kind of action (`post`) or a tool (`slack.post`). */
  id: string;
  label: string;
  rule: Rule;
  takes?: readonly Rule[];
  held?: HeldRule | null;
  /** Quiet, before the rule: "1 tool differs". */
  note?: ReactNode;
  mark?: RuleMark | null;
}

/** Rows of what agents can do, in one card. With `onPoint` a click on a row points at it, for the next message. */
export function RuleRows({
  rows,
  readOnly,
  onPick,
  pointed = null,
  onPoint,
}: {
  rows: readonly CanRow[];
  readOnly: boolean;
  onPick?: (id: string, rule: Rule) => void;
  /** The id of the row that was pointed at. */
  pointed?: string | null;
  onPoint?: (id: string) => void;
}) {
  return (
    <Card className="bg-transparent">
      {rows.map(({ id, label, rule, takes, held, note, mark }) => (
        <RuleRow
          key={id}
          data-rule={id}
          label={label}
          note={mark?.note ?? note}
          was={mark?.was}
          changed={mark?.label}
          pointed={pointed === id}
          onPoint={onPoint && (() => onPoint(id))}
        >
          <RulePicker label={label} value={rule} takes={takes} held={held} readOnly={readOnly} onPick={onPick && ((next) => onPick(id, next))} />
        </RuleRow>
      ))}
    </Card>
  );
}

/** Rows under a heading of their own, "Reads" and "Changes", with one menu that sets them all for who may. */
export function RuleGroup({
  title,
  total,
  rows,
  held,
  readOnly,
  onPick,
  onPickAll,
  ...pointing
}: Omit<Parameters<typeof RuleRows>[0], "rows" | "onPick"> & {
  title: string;
  /** How many there are, where not all of them are shown. */
  total?: number;
  rows: readonly CanRow[];
  held?: HeldRule | null;
  onPick?: (id: string, rule: Rule) => void;
  onPickAll?: (rule: Rule) => void;
}) {
  const id = useId();
  const together = sectionRule(rows.map(({ rule, held: own }) => ({ rule: effectiveRule(rule, own) })));
  const takes = RULES.filter((rule) => rows.some((row) => !row.takes || row.takes.includes(rule)));
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1">
      {/* The menu stands over the rules it sets. */}
      <div className="flex min-h-8 min-w-0 items-center justify-between gap-3 pr-[17px]">
        <h3 id={id} className="min-w-0 truncate text-sm text-muted-foreground">
          {title} <span className="tabular-nums">{(total ?? rows.length).toLocaleString("en-US")}</span>
        </h3>
        {rows.length > 1 && !readOnly && onPickAll ? <RulePicker label={`All ${title.toLowerCase()}`} value={together} takes={takes} held={held} onPick={onPickAll} /> : null}
      </div>
      <RuleRows rows={rows} readOnly={readOnly} onPick={onPick} {...pointing} />
    </section>
  );
}

const toolRow = (tool: ToolCan, mark: RuleMark | null): CanRow => ({
  id: tool.api,
  label: tool.title,
  rule: tool.rule,
  takes: tool.takes,
  held: tool.held,
  mark,
  note: tool.sometimes ? "when it changes something" : undefined,
});

/** What an account's agents can do, and who may change it changes it here. */
export function AccountRules({
  account,
  picked,
  onChange,
}: {
  account: Account;
  /** `at` of the save that is picked in its History: its rules are marked. */
  picked: string | null;
  onChange: (changes: RuleChange[]) => void;
}) {
  const { me } = useActiveWorkspace();
  const title = useId();
  const now = new Date(useNow(60_000));
  const kinds = kindsOf(account);
  const tools = kinds.flatMap((kind) => kind.tools);
  const lines = account.ruleChanges ?? [];
  const marks = { picked, viewerId: me.user.id, now };
  const showsTool = picked !== null && lines.some((line) => line.at === picked && line.api);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const all = tools.length > 0 && (showsTool || (chosen ?? false));

  const { pointed, point } = usePointedRule(account, kinds, tools);
  const readOnly = !account.canManage;
  const pickTool = (api: string, rule: Rule) => {
    const tool = tools.find((each) => each.api === api);
    if (tool) onChange([{ id: tool.ability, rule, api }]);
  };

  return (
    <section aria-labelledby={title} className="flex min-w-0 flex-col">
      <SectionTitle
        id={title}
        className="mb-1.5"
        action={
          tools.length > 0 && !showsTool ? (
            <SectionWord aria-expanded={all} onClick={() => setChosen(!all)}>
              {all ? "Show less" : "See all"}
            </SectionWord>
          ) : null
        }
      >
        What agents can do
      </SectionTitle>
      {all ? (
        <div className="flex min-w-0 flex-col gap-3">
          {toolsByEffect(account).map((part) => (
            <RuleGroup
              key={part.title}
              title={part.title}
              rows={part.tools.map((tool) => toolRow(tool, toolMark(tool, lines, marks)))}
              held={part.held}
              readOnly={readOnly}
              onPick={pickTool}
              onPickAll={(rule) => onChange(setAll(account, part.tools, rule))}
              pointed={pointed}
              onPoint={point}
            />
          ))}
        </div>
      ) : (
        <RuleRows
          rows={kinds.map((kind) => ({
            id: kind.id,
            label: kind.label,
            rule: kind.rule,
            takes: kind.takes,
            held: kind.held,
            mark: kindMark(kind, lines, marks),
            note: kind.differ ? `${plural(kind.differ, "tool", "tools")} ${kind.differ === 1 ? "differs" : "differ"}` : undefined,
          }))}
          readOnly={readOnly}
          onPick={(id, rule) => onChange([{ id, rule }])}
          pointed={pointed}
          onPoint={point}
        />
      )}
      <EveryPluginRule />
    </section>
  );
}

/** A click on a rule: the next message is about it. Once more takes that back. */
function usePointedRule(account: Account, kinds: ReturnType<typeof kindsOf>, tools: readonly ToolCan[]) {
  const [pointed, setPointed] = useState<string | null>(null);
  const kind = kinds.find((each) => each.id === pointed);
  const tool = kind ? undefined : tools.find((each) => each.api === pointed);
  const inKind = tool && kinds.find((each) => each.id === tool.ability);
  const row = kind ?? tool;
  const label = kind?.label ?? tool?.title;
  const about: About | null =
    row && label && pointed
      ? {
          kind: "account",
          id: account.id,
          label,
          parts: [
            {
              kind: "rule",
              label,
              id: pointed,
              text: ruleWords(effectiveRule(row.rule, row.held)).label,
              ...(inKind ? { in: { id: inKind.id, label: inKind.label } } : {}),
            },
          ],
          placeholder: "Ask about this rule",
          onClear: () => setPointed(null),
        }
      : null;
  usePointedAt(about);
  const point = (id: string) => {
    setPointed(id === pointed ? null : id);
    if (id !== pointed) bringChat();
  };
  return { pointed: row ? pointed : null, point };
}

/** The tool every use of a plugin goes through, which the workspace has a rule for too. */
const RUN_PLUGIN = "run_plugin_api";

/** The rule for every plugin where it holds back more than an account's rules say: the reader's own, unless the workspace has it blocked. */
export function everyPluginRule(rules: ToolRules | undefined): { rule: "ask" | "off"; whose: "workspace" | "yours" } | null {
  const tool = rules?.tools.find((each) => each.tool === RUN_PLUGIN);
  if (!rules || !tool) return null;
  const everyone = workspaceRule(tool, rules.workspace, rules.tools).rule;
  const own = everyone === "off" ? undefined : rules.personal.find((each) => each.tool === RUN_PLUGIN)?.rule;
  const rule = own ?? everyone;
  return rule === "allowed" ? null : { rule, whose: own ? "yours" : "workspace" };
}

function EveryPluginRule() {
  const { workspace } = useActiveWorkspace();
  const every = everyPluginRule(useQuery(toolRulesQuery(workspace.id)).data);
  if (!every) return null;
  const whose = every.whose === "yours" ? "your own rule" : "your workspace’s rule";
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      {every.rule === "ask" ? "All of these ask first for now" : "Agents can’t use any of these for now"}: that is {whose} for every plugin, in{" "}
      <Link {...at.settings("agent-rules")} className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
        Agent rules
      </Link>
      .
    </p>
  );
}
