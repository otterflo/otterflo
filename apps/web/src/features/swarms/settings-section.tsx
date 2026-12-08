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
 * Settings › Agent rules › "Agents that start agents" (contracts/agent-swarms.md, "Limits"):
 * whether runs may start agents at all, how many a run may start and how many work at once, one
 * level more, retries, routines' own limits, and whether agents may use people's own plans.
 * Owners and admins change them; members see them. A server without the setting shows nothing.
 */

type Patch = Parameters<ReturnType<typeof useSetHelpersSettings>["mutate"]>[0];

/** The choices a number setting offers, up to its most: 1, 2, 4, 8, … as far as the most allows, and the current value. */
export function numberChoices(most: number, current: number, least = 1): number[] {
  const steps = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 50].filter((value) => value >= least && value <= most);
  return [...new Set([...steps, current])].sort((a, b) => a - b);
}

function NumberSelect({ label, value, choices, disabled, onChange, zero }: { label: string; value: number; choices: readonly number[]; disabled: boolean; onChange: (value: number) => void; zero?: string }) {
  const text = (choice: number) => (choice === 0 && zero ? zero : String(choice));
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

export interface HelpersSettingsViewProps {
  settings: HelpersSettings;
  manage: boolean;
  saving: boolean;
  onChange: (patch: Patch) => void;
}

export function HelpersSettingsView({ settings, manage, saving, onChange }: HelpersSettingsViewProps) {
  const off = !manage || saving;
  return (
    <SettingsSection title="Agents that start agents" aside={manage ? undefined : "Owners and admins change these"}>
      <SettingsCard>
        <SettingsRow label="Runs can start agents" labelId="helpers-enabled-label" description="A run splits its work into tasks and starts agents on them, from its own budget." controlWidth="auto">
          <Switch aria-labelledby="helpers-enabled-label" checked={settings.enabled} disabled={off} onCheckedChange={(checked) => onChange({ enabled: Boolean(checked) })} />
        </SettingsRow>
        {settings.enabled ? (
          <>
            <SettingsRow label="Agents one run may start" description="Tries again and follow-ups count too.">
              <NumberSelect label="Agents one run may start" value={settings.maxPerLead} choices={numberChoices(HELPERS_MOST.maxPerLead, settings.maxPerLead)} disabled={off} onChange={(maxPerLead) => onChange({ maxPerLead })} />
            </SettingsRow>
            <SettingsRow label="Working at once" description="More wait for a place, and start as one ends.">
              <NumberSelect label="Working at once" value={settings.maxAtOnce} choices={numberChoices(HELPERS_MOST.maxAtOnce, settings.maxAtOnce)} disabled={off} onChange={(maxAtOnce) => onChange({ maxAtOnce })} />
            </SettingsRow>
            <SettingsRow label="Tries after the first" description="How often a run may start an agent again on the same task.">
              <NumberSelect label="Tries after the first" value={settings.retries} choices={numberChoices(HELPERS_MOST.retries, settings.retries, 0)} disabled={off} onChange={(retries) => onChange({ retries })} zero="None" />
            </SettingsRow>
            <SettingsRow label="Agents they start can start agents" labelId="helpers-depth-label" description="One level more. Limits count the whole tree." controlWidth="auto">
              <Switch aria-labelledby="helpers-depth-label" checked={settings.maxDepth >= 2} disabled={off} onCheckedChange={(checked) => onChange({ maxDepth: checked ? 2 : 1 })} />
            </SettingsRow>
          </>
        ) : null}
      </SettingsCard>
      {settings.enabled ? (
        <>
          <SettingsCard>
            <SettingsRow label="Agents a routine's run may start" description="The most each routine's owner can set. Routines start none until their owner says how many.">
              <NumberSelect
                label="Agents a routine's run may start"
                value={settings.routines.maxPerLead}
                choices={numberChoices(settings.maxPerLead, settings.routines.maxPerLead, 0)}
                disabled={off}
                onChange={(maxPerLead) => onChange({ routines: { maxPerLead } })}
                zero="None"
              />
            </SettingsRow>
            <SettingsRow label="Working at once, for a routine">
              <NumberSelect label="Working at once, for a routine" value={settings.routines.maxAtOnce} choices={numberChoices(settings.maxAtOnce, settings.routines.maxAtOnce)} disabled={off} onChange={(maxAtOnce) => onChange({ routines: { maxAtOnce } })} />
            </SettingsRow>
          </SettingsCard>
          <SettingsCard>
            <SettingsRow
              label="Agents can use people's own plans"
              labelId="helpers-plans-label"
              description="Only for runs a person started themselves, on the same computer or cloud machine, after they say yes each time. Never for routines."
              controlWidth="auto"
            >
              <Switch aria-labelledby="helpers-plans-label" checked={settings.plans === "allowed"} disabled={off} onCheckedChange={(checked) => onChange({ plans: checked ? "allowed" : "off" })} />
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
  // A server from before agents started agents: nothing to set yet.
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
