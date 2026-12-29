import { useQuery } from "@tanstack/react-query";
import { FactList } from "@otterflo/ui/components/fact-list";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { budgetsQuery } from "@/features/spend/api";
import { currentMonth, formatCents, monthLabel } from "@/features/spend/money";
import { BudgetBar } from "@/features/spend/spend-bits";
import { budgetLevel, fraction, monthLimit } from "@/features/spend/usage";
import { whoPays } from "./details";
import { dailyCap, perRunCents, runsADay, type RoutineDraft } from "./form";

/** What a routine can cost at most, who pays, and what stops it: known before anybody turns it on. */
export function WhatItCosts({
  draft,
  team,
  folder,
  usualCents,
  roleCapCents,
}: {
  draft: RoutineDraft;
  /** The team folder it is in. */
  team: string;
  /** What its own folder is called: the team's, or a project's. */
  folder: string;
  /** What a run may cost when nobody says; null until it is known. */
  usualCents: number | null;
  /** The most this person's role may give a run. */
  roleCapCents: number | null;
}) {
  const { me, workspace } = useActiveWorkspace();
  const budgets = useQuery({ ...budgetsQuery(workspace.id), staleTime: 60_000, retry: false }).data?.budgets;
  const mine = budgets?.find(({ scope, person }) => scope === "person" && person?.userId === me.user.id);
  const limit = mine ? monthLimit(mine) : 0;
  const [aRun, aDay] = [perRunCents(draft, usualCents, roleCapCents), dailyCap(draft, usualCents, roleCapCents)];
  const count = runsADay(draft);
  const runs = `${count} ${count === 1 ? "run" : "runs"}`;
  return (
    <FactList
      className="pt-1"
      rows={[
        {
          label: "Costs at most",
          value:
            aRun === null || aDay === null ? null : (
              <>
                {formatCents(aDay)} a day
                <span className="text-muted-foreground">
                  , {runs} of {formatCents(aRun)}
                </span>
              </>
            ),
        },
        { label: "Charged to", value: whoPays({ action: { kind: draft.action }, lanes: draft.lanes, folder: { path: `/${team}` } }, "You", workspace.name) },
        {
          label: `Your ${monthLabel(currentMonth())} budget`,
          value:
            mine && limit ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <BudgetBar fraction={fraction(mine.spentCents, limit)} level={budgetLevel(mine.spentCents, limit, mine.heldCents)} label="Spent this month" className="w-24" />
                <span>
                  {formatCents(mine.spentCents)} <span className="text-muted-foreground">of {formatCents(limit)}</span>
                </span>
              </span>
            ) : null,
        },
        { label: "Works as", value: "You, with what you can open. What it asks comes to your Inbox." },
        { label: "Pauses itself", value: `After 3 failed runs in a row, when a plugin it uses is disconnected, and when you leave ${workspace.name} or can’t open ${folder} anymore. Your Inbox says so each time.` },
      ]}
    />
  );
}
