import { Switch } from "@otterflo/ui/components/switch";
import { Alert02Icon } from "@otterflo/ui/lib/icons";
import { PageNote, SettingsCard, SettingsRow, SettingsSection } from "@/features/settings/settings-page";

/*
 * "Subagents my runs start may use my plan" (contracts/agent-swarms.md, "Plans"; the person's run
 * order, `helpersOnMyPlan`): off by default. On, a subagent a run of theirs starts may use their
 * own plan only when they started that run themselves, it runs on the same computer or cloud
 * machine, and they answer the start's card themselves. Shown once the run order carries the
 * setting.
 */

/** The run order's `helpersOnMyPlan`, or null on a server without it. */
export function helpersOnMyPlan(order: object): boolean | null {
  const value = (order as { helpersOnMyPlan?: unknown }).helpersOnMyPlan;
  return typeof value === "boolean" ? value : null;
}

export function HelpersOnMyPlanSetting({ order, onChange }: { order: object; onChange: (on: boolean) => void }) {
  const on = helpersOnMyPlan(order);
  if (on === null) return null;
  return (
    <SettingsSection title="Subagents your runs start">
      <SettingsCard>
        <SettingsRow
          label="Subagents my runs start may use my plan"
          labelId="helpers-on-my-plan-label"
          description="Only for runs you start yourself, on the same computer or cloud machine, and each start asks you first."
          controlWidth="auto"
        >
          <Switch aria-labelledby="helpers-on-my-plan-label" checked={on} onCheckedChange={(checked) => onChange(Boolean(checked))} />
        </SettingsRow>
      </SettingsCard>
      {on ? (
        <PageNote icon={Alert02Icon}>
          Several sessions at once draw on one plan's limits, which assume one person's ordinary use. Your workspace's keys stay the default.
        </PageNote>
      ) : null}
    </SettingsSection>
  );
}
