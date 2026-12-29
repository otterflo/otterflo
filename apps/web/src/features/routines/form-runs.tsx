import { useId } from "react";
import { Input } from "@otterflo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Switch } from "@otterflo/ui/components/switch";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { Textarea } from "@otterflo/ui/components/textarea";
import { FlashIcon, MagicWand01Icon, PencilEdit02Icon, Shield01Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { SettingsCard, SettingsRow } from "@/features/settings/settings-page";
import { formatCents } from "@/features/spend/money";
import { AgentsItMayStart } from "@/features/swarms/routine-field";
import { modeAllowed, RUN_MODES, runModeDescriptions, runModeLabels } from "@/features/tasks/picker-state";
import { ChoiceMenu, Problem } from "./editor-parts";
import { LIMITS, type RoutineDraft } from "./form";
import { NumberField } from "./form-fields";
import { LANE_LIMITS } from "./lanes";
import type { Routine, RunMode } from "./types";

/** A task it makes starts in one of these. */
const FIRST_STATUSES = ["backlog", "todo"] as const satisfies readonly TaskStatus[];

/** What becomes of a run: an answer in the routine's own chat, or a task on a board. */
export function EachRun({ draft, folder, problem, onChange }: { draft: RoutineDraft; /** What its folder is called. */ folder: string; problem?: string; onChange: (patch: Partial<RoutineDraft>) => void }) {
  const ids = { title: useId(), description: useId() };
  // A chat holds one run at a time, so lanes make tasks (contracts/routines.md, "Lanes").
  const hasLanes = draft.lanes.length > 0;
  const isTask = draft.action === "task";
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <Segmented
        label="Each run"
        value={draft.action}
        onChange={(action) => onChange({ action })}
        className="max-w-full"
        items={[
          { value: "chat", label: "Writes in its chat", disabled: hasLanes && isTask },
          { value: "task", label: "Makes a task and starts it" },
        ]}
      />
      {isTask ? (
        <SettingsCard>
          <SettingsRow label="Title" htmlFor={ids.title} error={<Problem>{problem}</Problem>}>
            <Input id={ids.title} value={draft.taskTitle} maxLength={LIMITS.title} aria-invalid={Boolean(problem) || undefined} onChange={(event) => onChange({ taskTitle: event.target.value })} />
          </SettingsRow>
          <SettingsRow label="Starts in" controlWidth="auto">
            <ChoiceMenu
              label="Starts in"
              value={draft.taskStatus}
              icon={isFirst(draft.taskStatus) ? <TaskStatusIcon status={draft.taskStatus} /> : null}
              items={FIRST_STATUSES.map((status) => ({ value: status as string, label: taskStatusLabels[status] }))}
              onPick={(taskStatus) => onChange({ taskStatus })}
            />
          </SettingsRow>
          <div className="flex flex-col gap-2 px-5 py-3">
            <label htmlFor={ids.description} className="text-[15px] leading-[22px] font-medium">
              Description
            </label>
            <Textarea id={ids.description} value={draft.taskDescription} maxLength={LIMITS.taskDescription} placeholder="What the task says before the instructions" onChange={(event) => onChange({ taskDescription: event.target.value })} className="min-h-16" />
            <p className="text-xs text-muted-foreground">
              <Filled name="routine" />, <Filled name="date" />, <Filled name="time" />
              {hasLanes ? (
                <>
                  , <Filled name="trigger" /> and <Filled name="lane" />
                </>
              ) : (
                <>
                  {" "}
                  and <Filled name="trigger" />
                </>
              )}{" "}
              are filled in each time.
            </p>
          </div>
        </SettingsCard>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {!isTask
          ? "All its runs write in one chat. It is yours, and you can share it."
          : hasLanes
            ? "Each lane’s task is on the board of its own folder. It lands In review once the work is done."
            : `Its tasks are on ${folder}’s board. Each lands In review once the work is done.`}
      </p>
    </div>
  );
}

const isFirst = (status: string): status is (typeof FIRST_STATUSES)[number] => (FIRST_STATUSES as readonly string[]).includes(status);

const Filled = ({ name }: { name: string }) => <code className="rounded-[4px] bg-chip px-1 py-px text-[12px] text-foreground">{`{{${name}}}`}</code>;

const MODE_ICONS: Record<RunMode, IconSvgElement> = { ask_before_changes: Shield01Icon, accept_edits: PencilEdit02Icon, auto: MagicWand01Icon, full_access: FlashIcon };

/** What a run may do without asking, and how much of it there may be. */
export function LimitRows({
  draft,
  routine,
  most,
  usualCents,
  problems,
  onChange,
}: {
  draft: RoutineDraft;
  routine: Routine | null;
  /** The most the workspace lets a run do without asking. */
  most: RunMode;
  /** What a run may cost when nobody says; null until it is known. */
  usualCents: number | null;
  problems: { mode?: string; budget?: string; maxRunsPerDay?: string };
  onChange: (patch: Partial<RoutineDraft>) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const ids = { mode: useId(), plan: useId(), budget: useId() };
  const hasLanes = draft.lanes.length > 0;
  // How long a run may take was said by an agent. It is only said here, not changed.
  const minutes = draft.maxMinutes ? `, and after ${draft.maxMinutes} ${draft.maxMinutes === 1 ? "minute" : "minutes"}` : "";
  return (
    <SettingsCard>
      <SettingsRow
        label="Mode"
        labelId={ids.mode}
        description={
          <>
            {runModeDescriptions[draft.mode]}
            {most === "full_access" ? null : ` ${workspace.name} allows up to ${runModeLabels[most]}.`}
          </>
        }
        controlWidth="auto"
        textWidth={280}
        error={<Problem>{problems.mode}</Problem>}
      >
        <Segmented
          label="Mode"
          value={draft.mode}
          onChange={(mode) => onChange({ mode })}
          items={RUN_MODES.map((mode) => ({ value: mode, label: runModeLabels[mode], icon: MODE_ICONS[mode], disabled: !modeAllowed(mode, most) && mode !== draft.mode }))}
          className="@max-[480px]/page:w-full @max-[480px]/page:flex-wrap @max-[480px]/page:*:grow"
        />
      </SettingsRow>
      <SettingsRow label="Plan first" htmlFor={ids.plan} description="It says what it will do and waits for your yes before it changes anything" controlWidth="auto">
        <Switch id={ids.plan} checked={draft.planFirst ?? false} onCheckedChange={(on) => onChange({ planFirst: on })} />
      </SettingsRow>
      <SettingsRow label="Budget for a run" htmlFor={ids.budget} description={`${hasLanes ? "For each lane. " : ""}It stops at the end of the step that goes over${minutes}`} controlWidth="auto" error={<Problem>{problems.budget}</Problem>}>
        <InputGroup size="lg" className="w-30">
          <InputGroupAddon>$</InputGroupAddon>
          <InputGroupInput
            id={ids.budget}
            inputMode="decimal"
            autoComplete="off"
            value={draft.budget}
            placeholder={usualCents === null ? "" : formatCents(usualCents).replace("$", "")}
            aria-invalid={Boolean(problems.budget) || undefined}
            onChange={(event) => onChange({ budget: event.target.value })}
          />
        </InputGroup>
      </SettingsRow>
      {hasLanes ? (
        <SettingsRow label="Lanes at once" description="The others wait their turn" controlWidth="auto">
          <NumberField label="Lanes at once" value={draft.maxLanesAtOnce} min={1} max={LANE_LIMITS.maxLanesAtOnce} onChange={(maxLanesAtOnce) => onChange({ maxLanesAtOnce })} />
        </SettingsRow>
      ) : null}
      <SettingsRow
        label="Runs a day"
        description={hasLanes ? "Each lane’s run counts, one at a time in a lane" : "One at a time: a start during a run is skipped"}
        controlWidth="auto"
        error={<Problem>{problems.maxRunsPerDay}</Problem>}
      >
        <NumberField label="Runs a day" value={draft.maxRunsPerDay} min={1} max={LIMITS.maxRunsPerDay} isWrong={Boolean(problems.maxRunsPerDay)} onChange={(maxRunsPerDay) => onChange({ maxRunsPerDay })} />
      </SettingsRow>
      <AgentsItMayStart value={draft.maxHelpers ?? 0} routine={routine} onChange={(maxHelpers) => onChange({ maxHelpers })} />
    </SettingsCard>
  );
}
