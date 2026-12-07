import { useQuery } from "@tanstack/react-query";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { agentSettingsQuery } from "@/features/settings/api";
import { hasHelpersSettings, parseHelpersSettings } from "./parse";

/*
 * A routine's "Agents it may start" (contracts/agent-swarms.md, "Routines"): up to how many
 * agents each of its runs may start, 0 by default, so a routine fans out only once its owner says
 * so. At most the workspace's routines limit. Hidden where the workspace turned agents that start
 * agents off, and until the API says the routine has the limit (`limits.maxHelpers`): the routes
 * refuse fields they don't know, so a routine from before it, or a new one, waits for that.
 */

/** Whether the API keeps a routine's `limits.maxHelpers`: it sends it on every routine once it does. */
export function routineTakesHelpers(routine: { limits: object } | null): boolean {
  return typeof (routine?.limits as { maxHelpers?: unknown } | undefined)?.maxHelpers === "number";
}

export function helperChoices(most: number, current: number): number[] {
  return [...new Set([...Array.from({ length: Math.max(0, most) + 1 }, (_, index) => index), current])].sort((a, b) => a - b);
}

export function AgentsItMayStartView({ value, most, onChange }: { value: number; most: number; onChange: (value: number) => void }) {
  const choices = helperChoices(most, value);
  const text = (count: number) => (count === 0 ? "None" : String(count));
  return (
    <div className="flex min-h-13 items-center gap-4 border-b border-border px-3 py-2 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm text-foreground">Agents it may start</span>
        <span className="text-xs text-muted-foreground">Each run may split its work into tasks and start up to this many agents, from its own budget</span>
      </div>
      <Select value={String(value)} items={Object.fromEntries(choices.map((count) => [String(count), text(count)]))} onValueChange={(next) => next !== null && next !== undefined && onChange(Number(next))}>
        <SelectTrigger aria-label="Agents it may start" className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((count) => (
            <SelectItem key={count} value={String(count)}>
              {text(count)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** In a routine's form, under Limits (routines/form-page.tsx). */
export function AgentsItMayStart({ value, onChange, routine }: { value: number; onChange: (value: number) => void; routine: { limits: object } | null }) {
  const { workspace } = useActiveWorkspace();
  const settings = useQuery({ ...agentSettingsQuery(workspace.id), staleTime: 30_000 });
  if (!routineTakesHelpers(routine) || !settings.data || !hasHelpersSettings(settings.data)) return null;
  const helpers = parseHelpersSettings((settings.data as { helpers?: unknown }).helpers);
  if (!helpers.enabled && value === 0) return null;
  return <AgentsItMayStartView value={value} most={helpers.enabled ? helpers.routines.maxPerLead : 0} onChange={onChange} />;
}
