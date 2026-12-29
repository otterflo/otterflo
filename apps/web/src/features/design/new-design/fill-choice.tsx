import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { FileName } from "@otterflo/ui/components/file-name";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { Add01Icon, Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { chatAgents } from "@/features/chats/picker";
import { FileIcon } from "@/features/files/file-icon";
import { budgetChoices, budgetKey, initialPickerState, pickerAgents, type PickerContext } from "@/features/tasks/picker-state";
import { pickerQueries } from "@/features/tasks/queries";
import { AgentLogo, type AgentEntry } from "@/lib/agents";
import type { SourceFile } from "./request";

/* The agent that fills a new design, and the files it fills it from. */

export interface FillAgent {
  id: string;
  name: string;
  entry: AgentEntry;
  /** An assistant picks a task up by itself, so it only fills a design that is tracked as one. */
  kind: "runner" | "assistant";
}

export interface FillAgents {
  agents: readonly FillAgent[];
  defaultId: string | null;
  /** What starting one on a task takes. */
  context: PickerContext | null;
  isLoading: boolean;
}

/** The agents that can fill a design here, as a task's picker offers them. */
export function useFillAgents(workspaceId: string): FillAgents {
  const queries = pickerQueries(workspaceId);
  const agentsQuery = useQuery({ ...queries.agents, staleTime: 60_000 });
  const settingsQuery = useQuery({ ...queries.settings, staleTime: 60_000 });
  const providersQuery = useQuery({ ...queries.providers, staleTime: 60_000 });
  const context = useMemo<PickerContext | null>(() => {
    if (!agentsQuery.data || !settingsQuery.data) return null;
    const { runners, assistants } = pickerAgents(agentsQuery.data, { defaultModel: settingsQuery.data.defaultModel, providers: providersQuery.data });
    return {
      agents: [...runners, ...assistants],
      budgets: budgetChoices(settingsQuery.data.defaultBudget),
      maxRunMode: settingsQuery.data.maxRunMode,
      defaultAgent: settingsQuery.data.defaultAgent,
      defaultBudgetKey: budgetKey(settingsQuery.data.defaultBudget),
    };
  }, [agentsQuery.data, settingsQuery.data, providersQuery.data]);
  const agents = useMemo<FillAgent[]>(() => {
    if (!context || !agentsQuery.data) return [];
    const runnable = new Set(chatAgents(agentsQuery.data).map((agent) => agent.id));
    return context.agents
      .filter((agent) => agent.available)
      .map((agent) => {
        const entry = agentsQuery.data!.find((candidate) => candidate.id === agent.id)!;
        return { id: agent.id, name: agent.name, entry, kind: agent.kind === "mcp" ? "assistant" : "runner" } as FillAgent;
      })
      .filter((agent) => agent.entry && (agent.kind === "assistant" || runnable.has(agent.id)));
  }, [context, agentsQuery.data]);
  return { agents, context, defaultId: context ? initialPickerState(context).agentId : null, isLoading: agentsQuery.isPending };
}

/** "[x] Otterflo agent fills it from [holiday-post.md] +", or in one line why no agent can, with the way out. */
export function FillChoice({
  agent,
  agents,
  isLoading,
  onAgent,
  filling,
  onFill,
  sources,
  others,
  onSources,
  whyNot,
  onPickTeam,
}: {
  agent: FillAgent | null;
  agents: readonly FillAgent[];
  isLoading: boolean;
  onAgent: (id: string) => void;
  filling: boolean;
  onFill: (fill: boolean) => void;
  sources: readonly SourceFile[];
  /** The folder's other files, to add. */
  others: readonly SourceFile[];
  onSources: (sources: SourceFile[]) => void;
  /** Why no agent can, in one line: they can't change anything in this folder. */
  whyNot?: string;
  /** Leads to a folder where one can. */
  onPickTeam?: () => void;
}) {
  if (whyNot) {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex min-h-7 items-center gap-2">
          <Checkbox id="new-design-fill" checked={false} disabled aria-describedby="new-design-fill-why" />
          <label htmlFor="new-design-fill" className="flex min-w-0 items-center gap-1.5 text-sm text-foreground opacity-50 select-none">
            {agent ? <AgentLogo agent={agent.entry} size={16} /> : null}
            {agent?.name ?? "An agent"} fills it
          </label>
        </div>
        <p id="new-design-fill-why" className="min-h-8 pl-6 text-xs text-muted-foreground">
          {whyNot}
          {onPickTeam ? (
            <>
              {" "}
              <button type="button" onClick={onPickTeam} className="rounded-xs whitespace-nowrap text-link outline-none hover:underline focus-visible:underline">
                Pick a team folder
              </button>
            </>
          ) : null}
        </p>
      </div>
    );
  }
  return (
    <div className="flex min-h-7 items-center gap-2">
      <Checkbox id="new-design-fill" checked={filling} disabled={!agent} onCheckedChange={(checked) => onFill(Boolean(checked))} />
      {agent ? (
        <>
          <AgentChoice agent={agent} agents={agents} onPick={onAgent} />
          <label htmlFor="new-design-fill" className="shrink-0 cursor-default text-sm text-foreground select-none">
            fills it from
          </label>
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
            {sources.map((source) => (
              <SourceChip key={source.nodeId} file={source} onRemove={() => onSources(sources.filter((each) => each.nodeId !== source.nodeId))} />
            ))}
            <AddSource
              files={others}
              onAdd={(file) => {
                onSources([...sources, file]);
                onFill(true);
              }}
            />
          </div>
        </>
      ) : (
        <span className="text-sm text-muted-foreground">{isLoading ? "Loading the agents…" : "No agent can fill it here"}</span>
      )}
    </div>
  );
}

function AgentChoice({ agent, agents, onPick }: { agent: FillAgent; agents: readonly FillAgent[]; onPick: (id: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <ChoiceButton variant="ghost" icon={<AgentLogo agent={agent.entry} size={16} />} aria-label={`Agent: ${agent.name}`} className="-mx-1.5 shrink-0 text-foreground">
            {agent.name}
          </ChoiceButton>
        }
      />
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuRadioGroup value={agent.id} onValueChange={(id: string) => id !== agent.id && onPick(id)}>
          {agents.map((choice) => (
            <DropdownMenuRadioItem key={choice.id} value={choice.id} label={choice.name} closeOnClick onPointerEnter={showCutText}>
              <AgentLogo agent={choice.entry} size={16} />
              <span {...CUT} className="min-w-0 truncate">
                {choice.name}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SourceChip({ file, onRemove }: { file: SourceFile; onRemove: () => void }) {
  return (
    <span className="flex h-6 min-w-0 shrink items-center gap-1 rounded-sm bg-chip pr-0.5 pl-1.5">
      <FileIcon name={file.name} className="size-3.5 shrink-0" />
      <span {...CUT} aria-label={file.name} onPointerEnter={showCutText} className="truncate text-xs text-foreground">
        <FileName name={file.name} />
      </span>
      <button
        type="button"
        aria-label={`Don't fill from ${file.name}`}
        onClick={onRemove}
        className="flex size-5 shrink-0 items-center justify-center rounded-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
      >
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-hidden className="size-3" />
      </button>
    </span>
  );
}

function AddSource({ files, onAdd }: { files: readonly SourceFile[]; onAdd: (file: SourceFile) => void }) {
  if (files.length === 0) return null;
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label="Fill from another file" />} />}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3" />
        </TooltipTrigger>
        <TooltipContent>Fill from another file</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" className="max-h-64 w-60">
        {files.map((file) => (
          <DropdownMenuItem key={file.nodeId} onClick={() => onAdd({ nodeId: file.nodeId, name: file.name, path: file.path })} onPointerEnter={showCutText}>
            <FileIcon name={file.name} />
            <span {...CUT} aria-label={file.name} className="min-w-0 flex-1 truncate">
              <FileName name={file.name} />
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
