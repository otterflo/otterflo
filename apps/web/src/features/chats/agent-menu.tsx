import { useNavigate } from "@tanstack/react-router";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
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
import { ArrowDown01Icon, HugeiconsIcon, Settings01Icon, UserLock01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentDisplayName, canStartAgent, isBuiltInAgent, unavailableText, type AgentEntry } from "@/lib/agents";
import { at } from "@/lib/links";
import { PresenceDot } from "@/features/runners/runner-mark";
import type { Where } from "@/features/runners/types";
import { RunsOnMenuGroup, showsRunsOn } from "@/features/runners/runs-on";
import { showsWhere, WhereMenuGroup } from "@/features/runners/where-picker";
import type { WhereOption } from "@/features/runners/where";
import { ownPlan, placeName, showsPlaces, type PlacePick } from "@/features/run-locations/choices";
import { PlaceMark, PlaceMenuGroup } from "@/features/run-locations/place-picker";
import { EffortMenu, type EffortChoice } from "./effort-menu";
import type { ModelChoice } from "./picker";

/** Where the message's run goes (W102): the places, the one picked, and how to change it. */
export interface WhereChoice {
  options: readonly WhereOption[];
  value: Where;
  onChange: (where: Where) => void;
  /**
   * The run-locations places (contracts/run-locations.md, "The run picker"), which replace the
   * runners and Macs above when the server lists them: Automatic first, then each place.
   */
  places?: PlacePick | null;
}

/*
 * The composer's agent menu (board 05, Composer; W21 for the agents' look): the agents that can
 * answer in a chat, each with its real logo, the built-in one marked "Built in", and the model
 * where the agent takes one. The trigger names the agent with the sparkle (W04). With runners, a
 * "Where" group says where the message's run goes (W102), and the trigger names the runner. With
 * run locations it is their group (Automatic, then each place), and the trigger names the place.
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
  myFiles,
  effort,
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
  /**
   * "Use Private files" (contracts/product-api.md, "Runs and Private"): let this chat's runs read the
   * person's own files, read-only. Left out where runs can't (no My files yet).
   */
  myFiles?: { on: boolean; onChange: (on: boolean) => void } | null;
  /**
   * How hard the built-in agent thinks (contracts/model-routing.md, "Effort"): its own control
   * beside this menu, hidden where the agent runs on the person's own plan, as the model is.
   */
  effort?: EffortChoice | null;
}) {
  const navigate = useNavigate();
  const name = agent ? agentDisplayName(agent) : "Pick an agent";
  // Run locations' places, when the server lists them and there is more than Otterflo cloud.
  const places = where?.places && showsPlaces(where.places.choices) ? where.places : null;
  // W102's "Where" list with workspace runners; W119's "Runs on" control with the person's Macs alone.
  const runsOn = !places && Boolean(where && showsRunsOn(where.options));
  const place = !places && where && (showsWhere(where.options) || runsOn) ? (where.options.find((option) => option.where === where.value) ?? null) : null;
  const runner = place?.runner ? place : null;
  // The place by name on the trigger: anything but Otterflo cloud.
  const picked = places && places.value !== "cloud" ? (places.choices.places.find((option) => option.where === places.value) ?? null) : null;
  const pickedName = places && places.value !== "cloud" ? placeName(places.choices, places.value) : null;
  // On a Mac (or the person's server or cloud machine), the agent uses their own plan and model: no model to pick.
  const onMac = places ? ownPlan(places.value) : place?.kind === "mac";
  return (
    <>
      <DropdownMenu open={open} onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}>
        <DropdownMenuTrigger
          disabled={disabled}
          aria-label={`Agent: ${name}${model && !onMac ? `, ${model.label}` : ""}${runner ? `, on ${runner.name}` : pickedName ? `, ${places?.value === "auto" ? "where: " : "on "}${pickedName}` : ""}`}
          className={cn(
            "flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-sm font-medium text-foreground transition-colors outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-50 aria-expanded:bg-accent",
            runner ? (onMac ? "max-w-80 bg-accent" : "max-w-80 bg-muted") : pickedName ? "max-w-80 bg-muted" : "max-w-56",
          )}
        >
          <AgentTile size="xs" />
          <span className="truncate">{name}</span>
          {pickedName ? (
            <>
              <span aria-hidden className="text-muted-foreground">
                ·
              </span>
              {picked ? <PlaceMark place={picked} /> : null}
              <span className="truncate">{pickedName}</span>
            </>
          ) : null}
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
        <DropdownMenuContent side="top" align="end" className={places ? "w-[22rem]" : place ? "w-80" : "w-72"}>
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
          {places ? (
            <>
              <DropdownMenuSeparator />
              <PlaceMenuGroup
                places={places.choices.places}
                order={places.choices.order}
                value={places.value}
                onChange={(next) => places.onChange(next as typeof places.value)}
                workspaceName={places.workspaceName}
                harness={places.harness}
              />
            </>
          ) : where && runsOn ? (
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
          {myFiles ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem className="h-auto gap-2 py-1.5" checked={myFiles.on} onCheckedChange={(on) => myFiles.onChange(on === true)}>
                <span className="flex w-4.5 shrink-0 justify-center self-start pt-0.5">
                  <HugeiconsIcon icon={UserLock01Icon} strokeWidth={1.5} />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span>Use Private files</span>
                  <span className="text-xs text-muted-foreground">The agent can read your own files. Only you see them.</span>
                </span>
              </DropdownMenuCheckboxItem>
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
      {effort && models.length > 0 && !onMac ? <EffortMenu effort={effort} disabled={disabled} /> : null}
    </>
  );
}
