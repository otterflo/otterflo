import { useId } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { InformationCircleIcon } from "@otterflo/ui/lib/icons";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { EffortSelect } from "@/features/chats/effort-select";
import { showsPlaces } from "@/features/run-locations/choices";
import { PlaceSelect } from "@/features/run-locations/place-picker";
import { runnerIdOf } from "@/features/runners/where";
import { showsWhere, WhereSelect } from "@/features/runners/where-picker";
import { PageNote, SettingsCard, SettingsRow } from "@/features/settings/settings-page";
import { modelLabel } from "@/features/tasks/format";
import type { PickerAgent } from "@/features/tasks/picker-state";
import type { RoutineDraft } from "./form";
import type { Routine } from "./types";
import { whereOf, type AgentChoices } from "./use-agent-choices";

/** Which agent does the work, with which model, how hard it thinks and where it runs. */
export function AgentRows({ draft, routine, choices, onChange }: { draft: RoutineDraft; routine: Routine | null; choices: AgentChoices; onChange: (patch: Partial<RoutineDraft>) => void }) {
  const { workspace } = useActiveWorkspace();
  const ids = { agent: useId(), model: useId(), effort: useId() };
  const { agent, agents, places } = choices;
  if (!choices.ready) {
    return (
      <SettingsCard>
        {["Agent", "Model"].map((label) => (
          <SettingsRow key={label} label={label}>
            <Skeleton className="h-8 w-full" />
          </SettingsRow>
        ))}
      </SettingsCard>
    );
  }

  // What its runs work with now, also when the workspace doesn't offer it anymore.
  const saved = routine?.agent.id === draft.agentId ? routine.agent : null;
  const agentName = agent?.name ?? saved?.name;
  const model = agent?.models.find(({ key }) => key === draft.modelKey);
  const modelName = model?.label ?? (draft.modelKey ? modelLabel(draft.modelKey.slice(draft.modelKey.indexOf("/") + 1)) : null);
  const pick = (next: PickerAgent) => {
    const patch = { agentId: next.id, modelKey: next.models[0]?.key ?? null };
    // How hard it thinks is a setting of the built-in agent's.
    onChange({ ...patch, ...(next.kind === "builtin" ? {} : { effort: null }), where: choices.placeFor(patch) });
  };

  return (
    <div className="flex flex-col gap-2.5">
      <SettingsCard>
        <SettingsRow label="Agent" labelId={ids.agent}>
          <Select
            value={draft.agentId}
            items={Object.fromEntries(agents.map(({ id, name }) => [id, name]))}
            onValueChange={(id) => {
              const next = agents.find((entry) => entry.id === id);
              if (next?.available) pick(next);
            }}
          >
            <SelectTrigger aria-labelledby={ids.agent} className="w-full">
              <SelectValue>
                {() => (
                  <span className="flex min-w-0 items-center gap-2">
                    {agent ? <Logo agent={agent} /> : null}
                    <span className="max-w-full shrink-0 truncate">{agentName ?? "The workspace’s own"}</span>
                    {agent || !saved ? null : <span className="min-w-0 truncate text-muted-foreground">not offered anymore</span>}
                  </span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {agents.map((entry) => (
                <SelectItem key={entry.id} value={entry.id} disabled={!entry.available}>
                  <Logo agent={entry} />
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                  {entry.reason ? <span className="shrink-0 text-xs text-muted-foreground">{entry.reason.short}</span> : null}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
        <SettingsRow label="Model" labelId={ids.model}>
          {agent && !agent.models.length ? (
            <span aria-labelledby={ids.model} className="flex min-h-8 items-center text-sm text-muted-foreground">
              It brings its own
            </span>
          ) : (
            <Select value={draft.modelKey} disabled={!agent} items={Object.fromEntries((agent?.models ?? []).map(({ key, label }) => [key, label]))} onValueChange={(key) => onChange({ modelKey: String(key), where: choices.placeFor({ modelKey: String(key) }) })}>
              <SelectTrigger aria-labelledby={ids.model} className="w-full">
                <SelectValue>
                  {() => (
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="max-w-full shrink-0 truncate">{modelName ?? "Its usual one"}</span>
                      <span className="min-w-0 truncate text-muted-foreground">{model ? model.detail : agent && draft.modelKey ? "not offered anymore" : null}</span>
                    </span>
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(agent?.models ?? []).map(({ key, label, detail }) => (
                  <SelectItem key={key} value={key}>
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </SettingsRow>
        {agent?.kind === "builtin" ? (
          <SettingsRow label="Effort" labelId={ids.effort} description="How hard it thinks">
            <EffortSelect value={draft.effort} labelId={ids.effort} defaultLabel="Workspace default" onChange={(effort) => onChange({ effort })} />
          </SettingsRow>
        ) : null}
        {places && "choices" in places ? (
          showsPlaces(places.choices) ? (
            <SettingsRow label="Runs on">
              <PlaceSelect
                places={places.choices.places}
                order={places.choices.order}
                value={places.now}
                workspaceName={workspace.name}
                harness={draft.agentId}
                automaticNote={places.choices.order.length ? `Where Otterflo's own runs go: ${places.choices.order.map(({ name }) => name).join(", then ")}` : "Where Otterflo's own runs go"}
                onChange={(where) => onChange({ where: whereOf(where) })}
              />
            </SettingsRow>
          ) : null
        ) : places && showsWhere(places.options) ? (
          <SettingsRow label="Runs on">
            <WhereSelect options={places.options} value={places.now ?? "cloud"} onChange={(where) => onChange({ where: runnerIdOf(where) ? (where as `runner:${string}`) : null })} />
          </SettingsRow>
        ) : null}
      </SettingsCard>
      {choices.leavesRunner ? <PageNote icon={InformationCircleIcon}>It ran on a runner, which only owners and admins can send runs to. Saving moves it to Otterflo cloud.</PageNote> : null}
    </div>
  );
}

const Logo = ({ agent }: { agent: PickerAgent }) => <AgentLogo agent={{ id: agent.id, logo: agent.logo, kind: agent.kind }} size={16} />;
