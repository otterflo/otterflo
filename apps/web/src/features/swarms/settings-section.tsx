import { useQuery } from "@tanstack/react-query";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { agentSettingsQuery } from "@/features/settings/api";
import { SettingsCard, SettingsRow, SettingsSection } from "@/features/settings/settings-page";
import { useSetHelpersSettings } from "./api";
import { hasHelpersSettings, parseHelpersSettings } from "./parse";
import { HELPERS_MOST, type HelpersSettings } from "./types";

/*
 * Settings › Agent rules › "Subagents" (contracts/agent-swarms.md, "Limits"): whether runs may
 * start subagents at all, how many a run may start and how many work at once, one level more,
 * retries, routines' own limits, and whether subagents may use people's own plans.
 * Owners and admins change them; members see them. A server without the setting shows nothing.
 */

type Patch = Parameters<ReturnType<typeof useSetHelpersSettings>["mutate"]>[0];

/** The choices a number setting offers, up to its most: 1, 2, 4, 8, … as far as the most allows, and the current value. */
export function numberChoices(most: number, current: number, least = 1): number[] {
  const steps = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 50].filter((value) => value >= least && value <= most);
  return [...new Set([...steps, current])].sort((a, b) => a - b);
}

function NumberSelect({ label, value, choices, manage, disabled, onChange, zero }: { label: string; value: number; choices: readonly number[]; manage: boolean; disabled: boolean; onChange: (value: number) => void; zero?: string }) {
  const text = (choice: number) => (choice === 0 && zero ? zero : String(choice));
  if (!manage) return <span className="text-sm tabular-nums">{text(value)}</span>;
  return (
    <Select
      value={String(value)}
      items={Object.fromEntries(choices.map((choice) => [String(choice), text(choice)]))}
      onValueChange={(next) => next !== null && next !== undefined && onChange(Number(next))}
      disabled={disabled}
    >
      <SelectTrigger aria-label={label} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map((choice) => (
          <SelectItem key={choice} value={String(choice)}>
            {text(choice)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function OnOff({ labeledBy, on, manage, disabled, onChange }: { labeledBy: string; on: boolean; manage: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  if (!manage) return <span className="text-sm">{on ? "On" : "Off"}</span>;
  return <Switch aria-labelledby={labeledBy} checked={on} disabled={disabled} onCheckedChange={(checked) => onChange(Boolean(checked))} />;
}

export interface HelpersSettingsViewProps {
  settings: HelpersSettings;
  manage: boolean;
  saving: boolean;
  onChange: (patch: Patch) => void;
}

export function HelpersSettingsView({ settings, manage, saving, onChange }: HelpersSettingsViewProps) {
  const who = { manage, disabled: saving };
  // A number to read is no field: it stands at the right, as "On" does.
  const controlWidth = manage ? 300 : "auto";
  return (
    <SettingsSection title="Subagents" aside={manage ? undefined : "Owners and admins change these"}>
      <SettingsCard>
        <SettingsRow label="Runs can start subagents" labelId="helpers-enabled-label" description="A run splits its work into tasks and starts subagents on them, from its own budget." controlWidth="auto">
          <OnOff labeledBy="helpers-enabled-label" on={settings.enabled} {...who} onChange={(enabled) => onChange({ enabled })} />
        </SettingsRow>
        {settings.enabled ? (
          <>
            <SettingsRow label="Subagents one run may start" description="Tries again and follow-ups count too." controlWidth={controlWidth}>
              <NumberSelect label="Subagents one run may start" value={settings.maxPerLead} choices={numberChoices(HELPERS_MOST.maxPerLead, settings.maxPerLead)} {...who} onChange={(maxPerLead) => onChange({ maxPerLead })} />
            </SettingsRow>
            <SettingsRow label="Working at once" description="More wait for a place, and start as one ends." controlWidth={controlWidth}>
              <NumberSelect label="Working at once" value={settings.maxAtOnce} choices={numberChoices(HELPERS_MOST.maxAtOnce, settings.maxAtOnce)} {...who} onChange={(maxAtOnce) => onChange({ maxAtOnce })} />
            </SettingsRow>
            <SettingsRow label="Tries after the first" description="How often a run may start a subagent again on the same task." controlWidth={controlWidth}>
              <NumberSelect label="Tries after the first" value={settings.retries} choices={numberChoices(HELPERS_MOST.retries, settings.retries, 0)} {...who} onChange={(retries) => onChange({ retries })} zero="None" />
            </SettingsRow>
            <SettingsRow label="Subagents can start subagents" labelId="helpers-depth-label" description="One level more. Limits count the whole tree." controlWidth="auto">
              <OnOff labeledBy="helpers-depth-label" on={settings.maxDepth >= 2} {...who} onChange={(on) => onChange({ maxDepth: on ? 2 : 1 })} />
            </SettingsRow>
          </>
        ) : null}
      </SettingsCard>
      {settings.enabled ? (
        <>
          <SettingsCard>
            <SettingsRow label="Subagents a routine's run may start" description="The most each routine's owner can set. Routines start none until their owner says how many." controlWidth={controlWidth}>
              <NumberSelect
                label="Subagents a routine's run may start"
                value={settings.routines.maxPerLead}
                choices={numberChoices(settings.maxPerLead, settings.routines.maxPerLead, 0)}
                {...who}
                onChange={(maxPerLead) => onChange({ routines: { maxPerLead } })}
                zero="None"
              />
            </SettingsRow>
            <SettingsRow label="Working at once, for a routine" controlWidth={controlWidth}>
              <NumberSelect label="Working at once, for a routine" value={settings.routines.maxAtOnce} choices={numberChoices(settings.maxAtOnce, settings.routines.maxAtOnce)} {...who} onChange={(maxAtOnce) => onChange({ routines: { maxAtOnce } })} />
            </SettingsRow>
          </SettingsCard>
          <SettingsCard>
            <SettingsRow
              label="Subagents can use people's own plans"
              labelId="helpers-plans-label"
              description="Only for runs a person started themselves, on the same computer or cloud machine, after they say yes each time. Never for routines."
              controlWidth="auto"
            >
              <OnOff labeledBy="helpers-plans-label" on={settings.plans === "allowed"} {...who} onChange={(on) => onChange({ plans: on ? "allowed" : "off" })} />
            </SettingsRow>
          </SettingsCard>
        </>
      ) : null}
    </SettingsSection>
  );
}

/** In Settings › Agent rules, next to the run modes (settings/agent-rules-page.tsx). */
export function HelpersSettingsSection({ workspaceId, manage }: { workspaceId: string; manage: boolean }) {
  const settings = useQuery(agentSettingsQuery(workspaceId));
  const update = useSetHelpersSettings(workspaceId);
  const raw = (settings.data as { helpers?: unknown } | undefined)?.helpers;
  // A server from before subagents: nothing to set yet.
  if (!settings.data || !hasHelpersSettings(settings.data)) return null;
  return (
    <HelpersSettingsView
      settings={parseHelpersSettings(raw)}
      manage={manage}
      saving={update.isPending}
      onChange={(patch) =>
        update.mutate(patch, {
          onError: (error) => toast.error("Couldn't change it", { description: error instanceof Error ? error.message : undefined }),
        })
      }
    />
  );
}
