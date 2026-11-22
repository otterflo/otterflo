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
import { AgentLogo } from "./agent-logo";
import { agentDisplayName, canStart, type AgentOption, type ModelChoice } from "./agents";

/*
 * The composer's agent menu (board 05, Composer; W21 for the agents' look): the agents that can
 * answer in a chat, each with its real logo, the built-in one marked "Built in", and the model
 * where the agent takes one. The trigger names the agent with the wand (W04).
 */
export function AgentMenu({
  agents,
  agent,
  onAgentChange,
  models,
  model,
  onModelChange,
  disabled,
}: {
  agents: readonly AgentOption[];
  agent: AgentOption | null;
  onAgentChange: (agentId: string) => void;
  models: readonly ModelChoice[];
  model: ModelChoice | null;
  onModelChange: (key: string) => void;
  disabled?: boolean;
}) {
  const navigate = useNavigate();
  const name = agent ? agentDisplayName(agent.id, agent.name) : "Pick an agent";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`Agent: ${name}${model ? `, ${model.label}` : ""}`}
        className="flex h-7 max-w-56 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-sm font-medium text-foreground transition-colors outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50 aria-expanded:bg-accent"
      >
        <AgentTile size="xs" />
        <span className="truncate">{name}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Works with your access</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={agent?.id ?? ""} onValueChange={(value) => onAgentChange(String(value))}>
            {agents.map((option) => {
              const unavailable = !canStart(option);
              const builtIn = option.builtIn || option.kind === "builtin";
              return (
                <DropdownMenuRadioItem
                  key={option.id}
                  value={option.id}
                  disabled={unavailable}
                  title={unavailable ? (option.unavailableReason ?? "Can't start right now") : undefined}
                  className="h-auto min-h-7 gap-2 py-1"
                >
                  <AgentLogo agentId={option.id} size={18} className={unavailable ? "opacity-50" : undefined} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{builtIn ? "Otterflo agent" : agentDisplayName(option.id, option.name)}</span>
                    {unavailable ? (
                      <span className="truncate text-xs text-muted-foreground">{option.unavailableReason ?? "Can't start right now"}</span>
                    ) : null}
                  </span>
                  {builtIn ? <span className="shrink-0 text-xs text-border-focus">Built in</span> : null}
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {models.length > 0 ? (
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
        <DropdownMenuItem className="h-7 gap-2" onClick={() => void navigate({ to: "/settings/api-keys" })}>
          <span className="flex w-4.5 shrink-0 justify-center">
            <HugeiconsIcon icon={Settings01Icon} strokeWidth={1.5} />
          </span>
          Manage agents
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
