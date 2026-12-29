import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { FactList } from "@otterflo/ui/components/fact-list";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { agentSettingsQuery, workspaceAgentsQuery } from "@/features/settings/api";
import { formatCents } from "@/features/spend/money";
import { modelLabel } from "@/features/tasks/format";
import { runModeLabels } from "@/features/tasks/picker-state";
import { findTeam, type RoutineProposal } from "./proposal";
import { proposalStore } from "./secret-store";
import { describeTrigger } from "./triggers";

let proposals = 0;

/**
 * The routine an agent asks to make, in place of its raw input on the card that waits: its instructions,
 * then what else there is to know before a yes, named as on a routine's page. "Edit in full" opens it in
 * the form, for the person the run works for.
 */
export function RoutineProposalCard({ proposal, input, requestedFor }: { proposal: RoutineProposal; input: unknown; requestedFor: { userId: string; name: string } }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false }).data;
  const settings = useQuery({ ...agentSettingsQuery(workspace.id), staleTime: 60_000, retry: false }).data;
  const { teams } = useTaskTeams();
  const team = findTeam(teams, proposal.team);
  const { action, budget, maxRunsPerDay, mode, triggers } = proposal;
  const agentId = proposal.agent ?? settings?.defaultAgent ?? null;
  const model = proposal.model ?? settings?.defaultModel ?? null;
  const perRun = budget.maxCostCents ?? settings?.defaultBudget.maxCostCents ?? null;
  const mine = requestedFor.userId === me.user.id;
  const runs = `${maxRunsPerDay} ${maxRunsPerDay === 1 ? "run" : "runs"} a day`;
  const aRun = [perRun === null ? null : formatCents(perRun), budget.maxMinutes ? `${budget.maxMinutes} minutes` : null].filter(Boolean).join(" and ");

  const editInFull = () => {
    const key = `proposal-${Date.now().toString(36)}-${++proposals}`;
    proposalStore.put(key, input);
    void navigate({ ...at.newRoutine(), search: { proposal: key, ...(team ? { team: team.id } : {}) } } as never);
  };

  return (
    <div className="flex min-w-0 flex-col items-start gap-2.5">
      <p
        dir="auto"
        // Once it scrolls, the arrow keys have to reach it.
        tabIndex={0}
        role="group"
        aria-label="Its instructions"
        className="max-h-60 w-full overflow-y-auto rounded-md bg-muted px-3 py-2.5 text-sm wrap-anywhere whitespace-pre-wrap text-foreground outline-none focus-visible:bg-accent"
      >
        {proposal.instruction}
      </p>
      <FactList
        className="w-full [&_dl]:gap-y-1 [&_dl]:text-xs"
        rows={[
          { label: "Starts", value: triggers.map((trigger) => describeTrigger(trigger)).join("\n") },
          { label: "Each run", value: action.kind === "chat" ? "Writes in its own chat" : `Makes a task in ${team?.name ?? proposal.team} and starts it` },
          { label: "Works for", value: mine ? "You, with your access" : requestedFor.name },
          { label: "Agent", value: [agents?.find(({ id }) => id === agentId)?.name ?? agentId, model ? modelLabel(model.id) : null].filter(Boolean).join(", ") },
          { label: "Mode", value: mode ? runModeLabels[mode] : "Same as this run" },
          { label: "At most", value: [aRun && `${aRun} a run`, runs, perRun === null ? null : `so ${formatCents(perRun * maxRunsPerDay)} a day`].filter(Boolean).join(", ") },
        ]}
      />
      {mine ? (
        <Button variant="link" size="sm" onClick={editInFull} className="h-5 px-0 text-xs">
          Edit in full
        </Button>
      ) : null}
    </div>
  );
}
