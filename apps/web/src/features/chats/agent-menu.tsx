import { useNavigate } from "@tanstack/react-router";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { ArrowDown01Icon, HugeiconsIcon, Settings01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentDisplayName, canStartAgent, isBuiltInAgent, unavailableText, type AgentEntry } from "@/lib/agents";
import { at } from "@/lib/links";
import { PresenceDot } from "@/features/runners/runner-mark";
import type { Where } from "@/features/runners/types";
import { RunsOnMenuGroup, showsRunsOn } from "@/features/runners/runs-on";
import { showsWhere, WhereMenuGroup } from "@/features/runners/where-picker";
import type { WhereOption } from "@/features/runners/where";
import type { ModelChoice } from "./picker";

/** Where the message's run goes (W102): the places, the one picked, and how to change it. */
export interface WhereChoice {
  options: readonly WhereOption[];
  value: Where;
  onChange: (where: Where) => void;
}

/*
 * The composer's agent menu (board 05, Composer; W21 for the agents' look): the agents that can
 * answer in a chat, each with its real logo, the built-in one marked "Built in", and the model
 * where the agent takes one. The trigger names the agent with the wand (W04). With runners, a
 * "Where" group says where the message's run goes (W102), and the trigger names the runner.
 */
export function AgentMenu({
  agents,
  agent,
  onAgentChange,
  models,
  model,
  onModelChange,
  where,
  canStart = canStartAgent,
  open,
  onOpenChange,
  disabled,
}: {
  agents: readonly AgentEntry[];
  agent: AgentEntry | null;
  onAgentChange: (agentId: string) => void;
  models: readonly ModelChoice[];
  model: ModelChoice | null;
  onModelChange: (key: string) => void;
  /** Owners and admins with runners; left out, the run goes to Otterflo cloud. */
  where?: WhereChoice | null;
  /** Whether an agent can start: here, or on one of the person's runners. */
  canStart?: (agent: AgentEntry) => boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
}) {
  const navigate = useNavigate();
  const name = agent ? agentDisplayName(agent) : "Pick an agent";
  // W102's "Where" list with workspace runners; W119's "Runs on" control with the person's Macs alone.
  const runsOn = Boolean(where && showsRunsOn(where.options));
  const place = where && (showsWhere(where.options) || runsOn) ? (where.options.find((option) => option.where === where.value) ?? null) : null;
  const runner = place?.runner ? place : null;
  // On a Mac, Claude Code uses the person's own plan and model: no model to pick.
  const onMac = place?.kind === "mac";
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`Agent: ${name}${model && !onMac ? `, ${model.label}` : ""}${runner ? `, on ${runner.name}` : ""}`}
        className={cn(
          "flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-sm font-medium text-foreground transition-colors outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50 aria-expanded:bg-accent",
          runner ? (onMac ? "max-w-80 bg-accent" : "max-w-80 bg-muted") : "max-w-56",
        )}
      >
        <AgentTile size="xs" />
        <span className="truncate">{name}</span>
        {runner?.presence ? (
          <>
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
            <PresenceDot presence={runner.presence} />
            <span className="truncate">{runner.name}</span>
          </>
        ) : null}
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className={place ? "w-80" : "w-72"}>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Works with your access</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={agent?.id ?? ""} onValueChange={(value) => onAgentChange(String(value))}>
            {agents.map((option) => {
              const unavailable = !canStart(option);
              const why = unavailable ? (unavailableText(option) ?? { short: "Not available", full: `${option.name} can't start right now.` }) : null;
              const builtIn = isBuiltInAgent(option);
              return (
                <DropdownMenuRadioItem
                  key={option.id}
                  value={option.id}
                  disabled={unavailable}
                  title={why?.full}
                  className="h-7 gap-2"
                >
                  <AgentLogo agent={option} size={18} className={unavailable ? "opacity-50" : undefined} />
                  <span className={cn("min-w-0 flex-1 truncate", unavailable && "text-muted-foreground")}>
                    {agentDisplayName(option, { list: true })}
                  </span>
                  {why ? <span className="sr-only">: {why.full}</span> : null}
                  {builtIn ? (
                    <span className="shrink-0 text-xs text-border-focus">Built in</span>
                  ) : why ? (
                    <span aria-hidden className="shrink-0 text-xs text-muted-foreground">
                      {why.short}
                    </span>
                  ) : null}
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {where && runsOn ? (
          <>
            <DropdownMenuSeparator />
            <RunsOnMenuGroup options={where.options} value={where.value} onChange={where.onChange} />
          </>
        ) : where && showsWhere(where.options) ? (
          <>
            <DropdownMenuSeparator />
            <WhereMenuGroup options={where.options} value={where.value} onChange={where.onChange} />
          </>
        ) : null}
        {models.length > 0 && !onMac ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="h-7 gap-2">
                <span className="w-4.5 shrink-0" aria-hidden />
                <span className="shrink-0">Model</span>
                <span className="ml-auto min-w-0 truncate pl-2 text-xs text-muted-foreground">{model?.label ?? ""}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-64">
                <DropdownMenuRadioGroup value={model?.key ?? ""} onValueChange={(value) => onModelChange(String(value))}>
                  {models.map((choice) => (
                    <DropdownMenuRadioItem key={choice.key} value={choice.key} className="gap-2">
                      <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{choice.detail}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="h-7 gap-2" onClick={() => void navigate(at.settings("api-keys"))}>
          <span className="flex w-4.5 shrink-0 justify-center">
            <HugeiconsIcon icon={Settings01Icon} strokeWidth={1.5} />
          </span>
          Manage agents
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
