import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { ArrowRight02Icon, BubbleChatIcon, CheckmarkSquare02Icon, DollarCircleIcon, FlashIcon, HugeiconsIcon, MagicWand01Icon, PencilEdit02Icon, Shield01Icon } from "@otterflo/ui/lib/icons";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace, initials } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { firstName } from "@/features/chats/format";
import { agentSettingsQuery, workspaceAgentsQuery } from "@/features/settings/api";
import { formatCents } from "@/features/spend/money";
import { modelLabel } from "@/features/tasks/format";
import { runModeLabels } from "@/features/tasks/picker-state";
import { useTaskTeams } from "@/features/tasks/task-bits";
import { TRIGGER_ICONS } from "./bits";
import { findTeam, proposalTriggerWords, type RoutineProposal } from "./proposal";
import { proposalStore } from "./secret-store";

let proposals = 0;

/**
 * What an agent's `create_routine` would make (W53), in place of its raw input on the approval
 * card: the trigger, the agent and model, what each run does, the instruction, and its limits.
 * "Edit in full" opens it in the new routine form, for the person the run acts for.
 */
export function RoutineProposalCard({ proposal, input, requestedFor }: { proposal: RoutineProposal; input: unknown; requestedFor: { userId: string; name: string } }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false });
  const settings = useQuery({ ...agentSettingsQuery(workspace.id), staleTime: 60_000, retry: false });
  const { teams } = useTaskTeams();
  const agentId = proposal.agent ?? settings.data?.defaultAgent ?? null;
  const agent = agents.data?.find((entry) => entry.id === agentId);
  const model = proposal.model ?? settings.data?.defaultModel ?? null;
  const perRun = proposal.budget.maxCostCents ?? settings.data?.defaultBudget.maxCostCents ?? null;
  const mine = requestedFor.userId === me.user.id;
  const first = proposal.triggers[0]!;
  const team = findTeam(teams, proposal.team);

  const editInFull = () => {
    const key = `proposal-${Date.now().toString(36)}-${++proposals}`;
    proposalStore.put(key, input);
    void navigate({ ...at.newRoutine(), search: { proposal: key, ...(team ? { team: team.id } : {}) } } as never);
  };

  const chip = "flex h-5.5 items-center gap-1 rounded-sm border border-border bg-background px-1.5 text-2xs font-medium text-foreground";
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-lg border border-border bg-muted/60">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
          <span className="flex h-6.5 items-center gap-1.5 rounded-sm border border-border bg-background px-2 text-xs text-foreground">
            <HugeiconsIcon icon={TRIGGER_ICONS[first.kind]} strokeWidth={1.75} aria-hidden className="size-3.5" />
            {proposalTriggerWords(first)}
            {proposal.triggers.length > 1 ? <span className="text-muted-foreground">+{proposal.triggers.length - 1}</span> : null}
          </span>
          <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.5} aria-hidden className="size-4 text-border-focus" />
          <span className="flex h-6.5 items-center gap-1.5 rounded-sm border border-border bg-background px-2 text-xs font-medium text-foreground">
            <AgentLogo agent={agent ?? (agentId ? { id: agentId } : null)} size={14} builtInMark="sparkle" />
            {agent?.name ?? agentId ?? "Default agent"}
            {model ? <span className="font-normal">· {modelLabel(model.id)}</span> : null}
          </span>
          <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.5} aria-hidden className="size-4 text-border-focus" />
          <span className="flex h-6.5 items-center gap-1.5 rounded-sm border border-border bg-background px-2 text-xs text-foreground">
            <HugeiconsIcon icon={proposal.action.kind === "chat" ? BubbleChatIcon : CheckmarkSquare02Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            {proposal.action.kind === "chat" ? "Posts in its own chat" : `Makes a task in ${team?.name ?? proposal.team}`}
          </span>
        </div>
        <p className="border-t border-border px-3 py-2.5 text-sm leading-5 break-words whitespace-pre-wrap text-foreground">“{proposal.instruction}”</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={chip}>
          <Avatar className="size-3.5 after:hidden" aria-hidden>
            <AvatarFallback className="text-[7px] leading-2">{initials(requestedFor.name)}</AvatarFallback>
          </Avatar>
          Runs as {mine ? "you" : firstName(requestedFor.name)}
        </span>
        <span className={chip}>
          <HugeiconsIcon icon={proposal.mode === "ask_before_changes" ? Shield01Icon : proposal.mode === "accept_edits" ? PencilEdit02Icon : proposal.mode === "auto" ? MagicWand01Icon : FlashIcon} strokeWidth={2} aria-hidden className="size-3" />
          {runModeLabels[proposal.mode]}
        </span>
        {perRun !== null ? (
          <span className={chip}>
            <HugeiconsIcon icon={DollarCircleIcon} strokeWidth={2} aria-hidden className="size-3" />
            {formatCents(perRun, { whole: true })} a run · at most {formatCents(perRun * proposal.maxRunsPerDay, { whole: true })} a day
          </span>
        ) : null}
        <span className={chip}>
          <HugeiconsIcon icon={FlashIcon} strokeWidth={2} aria-hidden className="size-3" />
          {proposal.maxRunsPerDay} runs a day · one at a time
        </span>
        {mine ? (
          <button type="button" onClick={editInFull} className="ml-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
            Edit in full
          </button>
        ) : null}
      </div>
    </div>
  );
}
