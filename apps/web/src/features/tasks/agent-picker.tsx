import { useQuery } from "@tanstack/react-query";
import { useMemo, useReducer, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverFooter, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowDown01Icon, ArrowUp01Icon, HugeiconsIcon, Search01Icon, SquareLock02Icon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { AgentSettings, ModelProvider } from "@/features/settings/api";
import { AskToGoOverButton, BudgetRefusedPanel } from "@/features/spend/ask";
import { budgetRefusal, type BudgetRefusal } from "@/features/spend/requests";
import { AgentLogo, type AgentEntry } from "@/lib/agents";
import { EffortSelect } from "@/features/chats/effort-select";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { readStored, writeStored } from "@/lib/local-storage";
import { useRunners } from "@/features/runners/api";
import { chatsOnlyReason } from "@/features/runners/macs";
import { useMyMacs } from "@/features/runners/macs-api";
import { RunsOnRow } from "@/features/runners/runs-on";
import type { Runner } from "@/features/runners/types";
import { WhereList } from "@/features/runners/where-picker";
import { PlaceList } from "@/features/run-locations/place-picker";
import { usePlaceChoices } from "@/features/run-locations/use-place-choices";
import { conflictingRunId, errorMessage } from "./api";
import {
  assignInput,
  budgetChoices,
  budgetKey,
  DEFAULT_RUN_MODE,
  filterAgents,
  initialPickerState,
  modeAllowed,
  pickerAgents,
  pickerPlace,
  pickerReducer,
  pickerRows,
  pickerWhereOptions,
  PICKER_MEMORY_VERSION,
  planFirstOff,
  primaryAction,
  RUN_MODES,
  runModeHints,
  runModeLabels,
  startRunInput,
  type PickerAgent,
  type PickerContext,
  type PickerMemory,
} from "./picker-state";
import { capNote, MAX_TASK_RUNS, taskRunsInput, useStartTaskRuns, type TaskRunsResult } from "./batch-runs";
import { pickerQueries, useStartRun, useUpdateTask } from "./queries";
import type { RunMode, StartRunInput, Task } from "./types";

/*
 * Start with an agent (W21): the agents the workspace offers, the ones this server can't run
 * grayed out with the reason; assistants that work over MCP below, which are assigned instead of
 * started; then the model, where it runs, the approvals mode (up to the workspace's cap) and the
 * budget. The agents list, the agent settings and the model providers are the settings screens'
 * own queries, so a change there shows here, and the picker asks again each time it opens.
 */

const isMemory = (value: unknown): value is PickerMemory => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export function AgentPicker({
  task,
  place,
  open,
  onOpenChange,
  trigger,
}: {
  task: Task;
  /** Where the agent works: the project's or the team's name. */
  place: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The button that opens the picker. */
  trigger: ReactElement;
}) {
  const { workspace } = useActiveWorkspace();
  const queries = pickerQueries(workspace.id);
  const agents = useQuery({ ...queries.agents, enabled: open, staleTime: 0 });
  const settings = useQuery({ ...queries.settings, enabled: open, staleTime: 0 });
  const providers = useQuery({ ...queries.providers, enabled: open });
  // Owners' and admins' runners (W102); members have none, so their runs go to Otterflo cloud.
  const remote = useRunners(workspace.id, workspace.role, { enabled: open });
  // The person's own Macs (W119): Claude Code can start there, on their own plan.
  const mine = useMyMacs(workspace.id, { enabled: open });
  const failed = agents.error ?? settings.error;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align="end" className="w-[520px] max-w-[calc(100vw-24px)] p-1.5">
        <PopoverTitle className="sr-only">Start with an agent</PopoverTitle>
        {agents.data && settings.data && remote.loaded && mine.loaded ? (
          <PickerBody
            task={task}
            place={place}
            context={pickerContext(agents.data, settings.data, providers.data, remote.runners, mine.macs, mine.servers)}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <PickerLoading failed={failed} unlisted={agents.data === null} />
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Several tasks at once ("Running several at once"): what they run with. */
export interface BatchTarget {
  /** As the screen shows them; the first 20 run. */
  taskIds: readonly string[];
  onStarted: (result: TaskRunsResult) => void;
}

/**
 * Run on several tasks (contracts/github.md, "Running several at once"): the same picker with one
 * agent, mode and place for all of them, Automatic first. Assistants that work over MCP, a model
 * and a budget aren't offered: each run starts as its task's own start would.
 */
export function BatchRunPicker({
  batch,
  place,
  open,
  onOpenChange,
  trigger,
}: {
  batch: BatchTarget;
  place: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
}) {
  const { workspace } = useActiveWorkspace();
  const queries = pickerQueries(workspace.id);
  const agents = useQuery({ ...queries.agents, enabled: open, staleTime: 0 });
  const settings = useQuery({ ...queries.settings, enabled: open, staleTime: 0 });
  const providers = useQuery({ ...queries.providers, enabled: open });
  const remote = useRunners(workspace.id, workspace.role, { enabled: open });
  const mine = useMyMacs(workspace.id, { enabled: open });
  const failed = agents.error ?? settings.error;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align="center" side="top" className="w-[520px] max-w-[calc(100vw-24px)] p-1.5">
        <PopoverTitle className="sr-only">Run on {batch.taskIds.length} tasks</PopoverTitle>
        {agents.data && settings.data && remote.loaded && mine.loaded ? (
          <PickerBody
            task={null}
            batch={batch}
            place={place}
            context={batchContext(pickerContext(agents.data, settings.data, providers.data, remote.runners, mine.macs, mine.servers))}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <PickerLoading failed={failed} unlisted={agents.data === null} />
        )}
      </PopoverContent>
    </Popover>
  );
}

/** A batch runs agents only: assistants over MCP are assigned one task at a time. */
export function batchContext(context: PickerContext): PickerContext {
  const agents = context.agents.filter((agent) => agent.kind !== "mcp");
  const defaultAgent = agents.some((agent) => agent.id === context.defaultAgent) ? context.defaultAgent : null;
  return { ...context, agents, defaultAgent };
}

function PickerLoading({ failed, unlisted }: { failed: unknown; unlisted: boolean }) {
  return failed || unlisted ? (
    <p className="px-2 py-6 text-center text-sm text-muted-foreground">
      {failed ? errorMessage(failed, "Can't load the agents.") : "This server doesn't list its agents yet."}
    </p>
  ) : (
    <div className="flex flex-col gap-1.5 p-1" aria-busy="true" aria-label="Loading the agents">
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} className="h-[30px] animate-pulse rounded-md bg-muted" />
      ))}
    </div>
  );
}

function pickerContext(
  agents: readonly AgentEntry[],
  settings: AgentSettings,
  providers: ModelProvider[] | undefined,
  remoteRunners: readonly Runner[],
  macs: readonly Runner[],
  /** The person's own servers (contracts/run-locations.md): an agent only one of them has can start too. */
  servers: readonly Runner[] = [],
): PickerContext {
  const { runners, assistants } = pickerAgents(agents, { defaultModel: settings.defaultModel, providers }, [...remoteRunners, ...servers], macs);
  return {
    agents: [...runners, ...assistants],
    budgets: budgetChoices(settings.defaultBudget),
    maxRunMode: settings.maxRunMode,
    defaultAgent: settings.defaultAgent,
    defaultBudgetKey: budgetKey(settings.defaultBudget),
    runners: remoteRunners,
    macs,
    providers,
  };
}

function PickerBody({
  task,
  batch,
  place,
  context: base,
  onClose,
}: {
  /** Null for a batch. */
  task: Task | null;
  batch?: BatchTarget;
  place: string;
  context: PickerContext;
  onClose: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const memoryKey = `otterflo.tasks.${workspace.id}.picker`;
  // The reducer reads the context of the last render: the places come in after the state they depend on.
  const latest = useRef(base);
  const [state, dispatch] = useReducer(
    (current: ReturnType<typeof initialPickerState>, action: Parameters<typeof pickerReducer>[1]) => pickerReducer(current, action, latest.current),
    undefined,
    () => initialPickerState(base, readStored<PickerMemory>(memoryKey, {}, isMemory)),
  );
  // Where the run goes (contracts/run-locations.md, "The run picker"): the agent's places and the
  // person's run order. A chats-only agent (Antigravity) can't take a task to a Mac. A server
  // without places keeps the runners and Macs above.
  const agentNow = base.agents.find((agent) => agent.id === state.agentId && agent.kind !== "mcp");
  const placeChoices = usePlaceChoices(workspace.id, agentNow?.id ?? null, { blockMac: agentNow ? (chatsOnlyReason(agentNow.entry, "task")?.full ?? null) : null });
  const context = useMemo<PickerContext>(() => ({ ...base, places: placeChoices.choices }), [base, placeChoices.choices]);
  latest.current = context;
  const placed = pickerPlace(state, context);
  const start = useStartRun(workspace.id, task?.id ?? "");
  const startMany = useStartTaskRuns(workspace.id);
  const assign = useUpdateTask(workspace.id);
  const [failed, setFailed] = useState<string | null>(null);
  // A monthly budget refused the start: the person can ask to go over it (features/spend, W44).
  const [refused, setRefused] = useState<{ refusal: BudgetRefusal; input: StartRunInput } | null>(null);

  const runners = context.agents.filter((agent) => agent.kind !== "mcp");
  const assistants = context.agents.filter((agent) => agent.kind === "mcp");
  const searching = state.query.trim().length > 0;
  const shownRunners = searching ? filterAgents(runners, state.query) : runners.filter((agent) => !agent.more || state.showMoreRunners);
  const shownAssistants = searching ? filterAgents(assistants, state.query) : assistants.filter((agent) => !agent.more || state.showMoreAssistants);
  const moreRunners = runners.filter((agent) => agent.more);
  const moreAssistants = assistants.filter((agent) => agent.more);
  const action = primaryAction(state, context.agents);
  const asking = refused !== null && action.kind === "start";
  const shownRows = pickerRows(state, context.agents, context.runners, context.macs, context.places);
  // A batch sends the agent, mode and place only: each run takes its own model and budget defaults.
  const rows = batch ? { ...shownRows, model: false, effort: false, budget: false } : shownRows;
  const count = batch ? Math.min(batch.taskIds.length, MAX_TASK_RUNS) : 1;
  const cap = batch ? capNote(batch.taskIds.length) : null;
  const places = pickerWhereOptions(state, context);
  const selected = context.agents.find((agent) => agent.id === state.agentId);
  const busy = start.isPending || assign.isPending || startMany.isPending;
  // Until the agent's places first load, the rows wait, so the model and budget don't come and go.
  const placesPending = !placeChoices.loaded;
  // Plan first can't run on the person's own Mac, server or cloud machine: it shows off there, and isn't sent.
  const planOff = planFirstOff(state, context);

  function remember() {
    writeStored(memoryKey, {
      agentId: state.agentId ?? undefined,
      mode: state.mode,
      planFirst: state.planFirst || undefined,
      budgetKey: state.budgetKey ?? undefined,
      modelKey: state.modelKey ?? undefined,
      effort: state.effort ?? undefined,
      where: context.places ? (state.place ?? undefined) : state.where === "docker" ? undefined : state.where,
      v: PICKER_MEMORY_VERSION,
    } satisfies PickerMemory);
  }

  function submit() {
    if (action.disabled || busy || !selected || (action.kind === "start" && placesPending)) return;
    setFailed(null);
    if (action.kind === "assign" && task) {
      const input = assignInput(selected);
      if (!input) return;
      assign.mutate(
        { task, input },
        {
          onSuccess: () => {
            remember();
            onClose();
            toast.success(`Assigned to ${selected.name}`, { description: "It picks the task up the next time it checks in." });
          },
        },
      );
      return;
    }
    const input = startRunInput(state, context);
    if (!input) return;
    if (batch) {
      startMany.mutate(taskRunsInput(batch.taskIds, input), {
        onSuccess: (result) => {
          remember();
          onClose();
          batch.onStarted(result);
        },
        onError: (error) => setFailed(errorMessage(error, "The runs couldn't start. Try again.")),
      });
      return;
    }
    start.mutate(input, {
      onSuccess: () => {
        remember();
        onClose();
      },
      onError: (error) => {
        if (conflictingRunId(error)) {
          onClose();
          toast("An agent is already working on this task", { description: "Its card is in the activity." });
          return;
        }
        const refusal = budgetRefusal(error);
        if (refusal) {
          setRefused({ refusal, input });
          return;
        }
        setFailed(errorMessage(error, "The agent couldn't start. Try again."));
      },
    });
  }

  return (
    <>
      <div className="flex h-[30px] shrink-0 items-center gap-2 rounded-md border border-border bg-muted px-2.5 focus-within:border-border-focus">
        <HugeiconsIcon icon={Search01Icon} strokeWidth={2} aria-hidden className="size-3.5 text-muted-foreground" />
        <input
          autoFocus
          value={state.query}
          onChange={(event) => dispatch({ type: "query", query: event.target.value })}
          placeholder="Find an agent"
          aria-label="Find an agent"
          className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        />
      </div>

      <GroupLabel title={batch ? `Runs on ${count} ${count === 1 ? "task" : "tasks"}` : "Runs on this task"} note="Starts now" />
      {shownRunners.length > 0 ? (
        <div role="radiogroup" aria-label="Agents that run on the task" className="grid grid-cols-2 gap-1 pt-1 pb-0.5">
          {shownRunners.map((agent) => (
            <AgentOption key={agent.id} agent={agent} selected={state.agentId === agent.id} onPick={() => dispatch({ type: "agent", id: agent.id })} />
          ))}
        </div>
      ) : (
        <p className="px-1.5 py-1.5 text-xs text-muted-foreground">No agent by that name runs here.</p>
      )}
      {!searching && moreRunners.length > 0 ? (
        <button
          type="button"
          aria-expanded={state.showMoreRunners}
          onClick={() => dispatch({ type: "more", group: "runners" })}
          className="mt-0.5 flex h-7 shrink-0 items-center gap-2 rounded-sm px-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent"
        >
          <HugeiconsIcon icon={state.showMoreRunners ? ArrowUp01Icon : ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3.5 text-muted-foreground" />
          <span className="text-xs font-medium whitespace-nowrap text-foreground/80">
            {state.showMoreRunners ? "Fewer" : `${moreRunners.length} more`}
          </span>
          {state.showMoreRunners ? null : (
            <>
              <span className="flex items-center gap-[3px]">
                {moreRunners.slice(0, 3).map((agent) => (
                  <AgentLogo key={agent.id} agent={agent} size={16} />
                ))}
              </span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {moreRunners.map((agent) => agent.name).join(", ")}, any ACP agent
              </span>
            </>
          )}
        </button>
      ) : null}

      {assistants.length > 0 ? (
        <>
          <Divider />
          <GroupLabel title="Works over MCP" note="Picks it up next time it checks in" />
          <div role="radiogroup" aria-label="Assistants that work over MCP" className="flex flex-wrap gap-1 pt-1 pb-1.5">
            {shownAssistants.map((agent) => {
              const active = state.agentId === agent.id;
              return (
                <button
                  key={agent.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => dispatch({ type: "agent", id: agent.id })}
                  className={cn(
                    "flex h-[26px] items-center gap-1.5 rounded-md border pr-[9px] pl-1 text-xs outline-none transition-colors",
                    active
                      ? "border-primary/25 bg-tint font-medium text-tint-foreground focus-visible:border-primary/60"
                      : "border-border text-foreground hover:bg-accent focus-visible:border-border-focus focus-visible:bg-accent",
                  )}
                >
                  <AgentLogo agent={agent} size={18} />
                  {agent.name}
                </button>
              );
            })}
            {!searching && moreAssistants.length > 0 ? (
              <button
                type="button"
                aria-expanded={state.showMoreAssistants}
                onClick={() => dispatch({ type: "more", group: "assistants" })}
                className="flex h-[26px] items-center rounded-md border border-dashed border-border-focus/60 px-[9px] text-xs font-medium text-foreground/80 outline-none hover:bg-accent focus-visible:border-border-focus focus-visible:bg-accent"
              >
                {state.showMoreAssistants ? "Fewer" : `${moreAssistants.length} more`}
              </button>
            ) : null}
            {searching && shownAssistants.length === 0 ? <span className="px-0.5 text-xs text-muted-foreground">No assistant by that name.</span> : null}
          </div>
        </>
      ) : null}

      <Divider className="mt-0.5" />
      {rows.settings && selected && placesPending ? (
        <div className="flex flex-col gap-1.5 px-1 py-1" aria-busy="true" aria-label="Loading where it can run">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="h-[26px] animate-pulse rounded-md bg-muted" />
          ))}
        </div>
      ) : rows.settings && selected ? (
        <div className="flex flex-col px-1">
          {rows.model ? (
            <SettingRow label="Model">
              <Select value={state.modelKey} onValueChange={(value) => value && dispatch({ type: "model", key: String(value) })}>
                <SelectTrigger className="w-full" aria-label="Model">
                  <SelectValue>
                    {(value: string | null) => {
                      const model = selected.models.find((choice) => choice.key === value);
                      return model ? (
                        <span className="truncate">
                          {model.label} <span className="text-muted-foreground">· {model.detail}</span>
                        </span>
                      ) : (
                        "Pick a model"
                      );
                    }}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {selected.models.map((model) => (
                    <SelectItem key={model.key} value={model.key}>
                      {model.label} <span className="text-muted-foreground">· {model.detail}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingRow>
          ) : null}
          {rows.effort ? (
            <SettingRow label="Effort">
              <EffortSelect value={state.effort} defaultLabel="Default" onChange={(effort) => dispatch({ type: "effort", effort })} />
            </SettingRow>
          ) : null}
          <SettingRow label="Approvals">
            <Select value={state.mode} onValueChange={(value) => value && dispatch({ type: "mode", mode: value as RunMode })}>
              <SelectTrigger className="w-full" aria-label="Approvals">
                <SelectValue>{(value: RunMode) => runModeLabels[value] ?? runModeLabels[DEFAULT_RUN_MODE]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {RUN_MODES.map((mode) => {
                  const allowed = modeAllowed(mode, context.maxRunMode);
                  return (
                    <SelectItem key={mode} value={mode} disabled={!allowed}>
                      {runModeLabels[mode]}
                      <span className="text-muted-foreground">· {allowed ? runModeHints[mode] : "off in this workspace"}</span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </SettingRow>
          <SettingRow label="Plan first">
            <label className="flex min-w-0 flex-1 items-center gap-2.5">
              <Switch aria-label="Plan first" checked={state.planFirst && !planOff} disabled={planOff} onCheckedChange={(on) => dispatch({ type: "planFirst", on: on === true })} />
              <span className="truncate text-xs text-muted-foreground">
                {planOff ? "Runs on Otterflo's runners and remote runners only, for now" : "Changes nothing until you approve its plan"}
              </span>
            </label>
          </SettingRow>
          {rows.budget ? (
            <SettingRow label="Budget">
              <Select value={state.budgetKey} onValueChange={(value) => value && dispatch({ type: "budget", key: String(value) })}>
                <SelectTrigger className="w-full" aria-label="Budget">
                  <SelectValue>
                    {(value: string | null) => context.budgets.find((budget) => budget.key === value)?.label ?? "Pick a budget"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {context.budgets.map((budget) => (
                    <SelectItem key={budget.key} value={budget.key}>
                      {budget.label}
                      {budget.key === context.defaultBudgetKey ? <span className="text-muted-foreground">· default</span> : null}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingRow>
          ) : null}
          {rows.runsOn ? (
            <>
              <Divider className="mt-1" />
              <RunsOnRow
                options={places}
                value={state.where === "docker" ? "cloud" : state.where}
                onChange={(where) => dispatch({ type: "where", where })}
                labelClassName="w-[84px]"
              />
            </>
          ) : null}
          {rows.where && context.places ? (
            <>
              <Divider className="mt-1" />
              <PlaceList
                places={context.places.places}
                order={context.places.order}
                value={placed ?? "cloud"}
                onChange={(where) => dispatch({ type: "where", where })}
                workspaceName={workspace.name}
                harness={selected.id}
              />
            </>
          ) : rows.where ? (
            <>
              <Divider className="mt-1" />
              <WhereList
                options={places}
                value={state.where === "docker" ? "cloud" : state.where}
                onChange={(where) => dispatch({ type: "where", where })}
              />
            </>
          ) : null}
        </div>
      ) : selected?.kind === "mcp" ? (
        <p className="px-1.5 py-2 text-xs text-muted-foreground">
          {selected.name} picks the task up with <code className="font-mono">next_task</code> the next time it checks in, with the access of
          the person who connected it.
        </p>
      ) : (
        <p className="px-1.5 py-2 text-xs text-muted-foreground">Pick an agent above.</p>
      )}

      {refused && asking ? <BudgetRefusedPanel refusal={refused.refusal} className="-mx-1.5 mt-1.5" /> : null}
      {cap ? (
        <p className="mx-1 mt-1 rounded-md bg-muted px-2.5 py-2 text-xs text-muted-foreground">{cap}</p>
      ) : null}
      {failed ? (
        <p role="alert" className="mx-1 mt-1 rounded-md bg-destructive/8 px-2.5 py-2 text-xs text-destructive">
          {failed}
        </p>
      ) : null}

      <PopoverFooter>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">Works with your access, in {place}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <Button variant="outline" shortcut="escape" onClick={onClose}>
            Cancel
          </Button>
          <Button shortcut={asking ? undefined : "mod+enter"} disabled={action.disabled || asking || (action.kind === "start" && placesPending)} loading={busy} onClick={submit}>
            {batch ? `Start ${count} ${count === 1 ? "run" : "runs"}` : action.label}
          </Button>
          {refused && asking && task?.id ? <AskToGoOverButton input={{ task: { taskId: task.id, ...refused.input } }} onAsked={onClose} /> : null}
        </span>
      </PopoverFooter>
    </>
  );
}

function GroupLabel({ title, note }: { title: string; note: string }) {
  return (
    <div className="flex h-7 shrink-0 items-center justify-between px-1.5 pt-1.5">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      <span className="text-xs text-muted-foreground/80">{note}</span>
    </div>
  );
}

function Divider({ className }: { className?: string }) {
  return <div aria-hidden className={cn("-mx-1.5 my-1 h-px shrink-0 bg-border", className)} />;
}

function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-2">
      <span className="w-[84px] shrink-0 text-sm text-foreground/80">{label}</span>
      <div className="flex min-w-0 flex-1">{children}</div>
    </div>
  );
}

function AgentOption({ agent, selected, onPick }: { agent: PickerAgent; selected: boolean; onPick: () => void }) {
  const button = (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={agent.available ? undefined : true}
      onClick={onPick}
      className={cn(
        "flex h-[30px] min-w-0 items-center gap-2 rounded-md border px-2 text-left text-sm outline-none transition-colors",
        selected
          ? "border-primary/25 bg-tint font-medium text-tint-foreground focus-visible:border-primary/60"
          : "border-border bg-background text-foreground focus-visible:border-border-focus",
        agent.available ? (selected ? "" : "hover:bg-accent focus-visible:bg-accent") : "cursor-not-allowed",
      )}
    >
      <AgentLogo agent={agent} size={18} className={cn(!agent.available && "opacity-50 grayscale")} />
      <span className={cn("min-w-0 flex-1 truncate", !agent.available && "text-muted-foreground")}>{agent.name}</span>
      {selected ? (
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.25} aria-hidden className="size-3.5 shrink-0 text-tint-foreground" />
      ) : agent.kind === "builtin" ? (
        <span className="shrink-0 text-xs text-muted-foreground">Built in</span>
      ) : agent.reason ? (
        <span className="shrink-0 truncate text-xs text-muted-foreground">{agent.reason.short}</span>
      ) : null}
    </button>
  );
  if (!agent.reason) return button;
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      {/* The reason is a sentence: it wraps instead of running out of the tooltip. */}
      <TooltipContent className="h-auto max-w-72 py-1.5 whitespace-normal">{agent.reason.full}</TooltipContent>
    </Tooltip>
  );
}
