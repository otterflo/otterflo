import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { RulePicker, RuleRow } from "@otterflo/ui/components/rule-picker";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import type { Rule } from "@otterflo/ui/lib/rule-words";
import { DATABASE_READ_TOOLS, sectionChanges, sectionRule, toolItems, toolRuleOf, type RuleChange } from "@/features/plugins/abilities";
import { toolRulesQuery, useSetToolRules } from "@/features/settings/api";
import { Lately } from "@/features/tools/lately";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import type { Source } from "./api";

/** The rules a tool of Otterflo's own can have. */
const TAKES: readonly Rule[] = ["allowed", "ask", "off"];

/**
 * A database's Overview: what agents may do with it, which is one thing, and what they read lately. Its rules
 * are the workspace's for the three tools that read databases, so they are the same for every one.
 */
export function DatabaseOverview({ source, manage }: { source: Source; manage: boolean }) {
  return (
    <>
      <ReadingRules manage={manage} />
      <Lately pluginId={source.id} empty="No agent has read it yet." className="mt-6" />
    </>
  );
}

function ReadingRules({ manage }: { manage: boolean }) {
  const { workspace } = useActiveWorkspace();
  const rules = useQuery(toolRulesQuery(workspace.id));
  const save = useSetToolRules(workspace.id);
  const title = useId();
  const tools = toolItems(DATABASE_READ_TOOLS, rules.data);
  const together = sectionRule(tools);
  // Three rules that differ can't be told in one word, so they start out open.
  const [picked, setPicked] = useState<boolean | null>(null);
  const all = picked ?? (tools.length > 0 && together === null);
  // A server that has no such tools has no rules for them either.
  if (rules.isSuccess && !tools.length) return null;

  const change = (changes: readonly RuleChange[]) => {
    if (!changes.length) return;
    // What is open stays open while someone changes it.
    setPicked(all);
    save.mutate(
      changes.map(({ id, rule }) => ({ tool: id, rule: toolRuleOf(rule) })),
      { onError: (error) => toast.error("Couldn’t change the rule", { description: failureText(error, "Try again in a moment.") }) },
    );
  };

  return (
    <section aria-labelledby={title} className="flex min-w-0 flex-col">
      <SectionTitle
        id={title}
        className="mb-1.5"
        action={
          tools.length > 0 ? (
            <Button variant="ghost" size="sm" className="-mr-1.5 px-1.5 text-xs font-normal text-muted-foreground" aria-expanded={all} onClick={() => setPicked(!all)}>
              {all ? "Show less" : "See all"}
            </Button>
          ) : null
        }
      >
        What agents can do
      </SectionTitle>
      {rules.isError ? (
        <p className="flex min-h-11 flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
          Couldn't load the rules.
          <Button variant="outline" size="sm" onClick={() => void rules.refetch()}>
            Try again
          </Button>
        </p>
      ) : (
        <Card className="bg-transparent">
          {rules.isPending ? (
            <div aria-busy="true" aria-label="Loading the rules" className="flex h-11 items-center justify-between px-5">
              <Skeleton className="h-2.5 w-28" />
              <Skeleton className="h-2.5 w-24" />
            </div>
          ) : all ? (
            tools.map((tool) => (
              <RuleRow key={tool.id} label={tool.label}>
                <RulePicker label={tool.label} value={tool.rule} takes={TAKES} disabled={save.isPending} readOnly={!manage} onPick={(rule) => change([{ id: tool.id, rule }])} />
              </RuleRow>
            ))
          ) : (
            <RuleRow label="Reading data">
              <RulePicker label="Reading data" value={together} takes={TAKES} disabled={save.isPending} readOnly={!manage} onPick={(rule) => change(sectionChanges(tools, rule))} />
            </RuleRow>
          )}
        </Card>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        An agent sees what the person it works for sees, and can’t change anything in it. The rule is the same for every database.
        {manage ? (
          <>
            {" "}
            <Link {...at.settings("agent-rules")} className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
              All rules
            </Link>
          </>
        ) : null}
      </p>
    </section>
  );
}
