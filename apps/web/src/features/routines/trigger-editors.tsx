import { useMemo } from "react";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Input } from "@otterflo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Segmented } from "@otterflo/ui/components/segmented";
import { CheckmarkSquare02Icon, File01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { TRIGGER_ICONS } from "./bits";
import { checkCron, HOUR_STEPS, nextLabels, nextTimes, REPEAT_KINDS, scheduleCron, toggleDay, WEEK, withRepeat, type ScheduleDraft } from "./cron";
import { cardIcon, CheckMenu, ChoiceMenu, EditorCard, EditorLine, LineWords, RemoveButton, TimeField } from "./editor-parts";
import { TimeZonePicker } from "./time-zone-picker";
import {
  describeDraft,
  eventSubject,
  eventVerbs,
  FILE_EVENTS,
  GITHUB_CHOICES,
  STATUS_CHOICES,
  statusWords,
  TASK_EVENTS,
  toggleEvent,
  toggleGithub,
  triggerProblem,
  withSubject,
  type EventTriggerDraft,
  type GithubTriggerDraft,
  type ScheduleTriggerDraft,
  type TriggerDraft,
  type WebhookTriggerDraft,
} from "./triggers";

export const FILE_ICON = File01Icon;

export const TRIGGER_TITLES: Record<TriggerDraft["kind"], string> = { schedule: "Schedule", event: "File or task", webhook: "Webhook", github: "GitHub", plugin: "Email" };

/** One thing that starts a routine, with what can be changed about it. Mail has a card of its own (./plugin-editor.tsx). */
export function TriggerEditor({
  draft,
  folderName,
  onChange,
  onRemove,
  showProblem,
}: {
  draft: TriggerDraft;
  folderName: string;
  onChange: (draft: TriggerDraft) => void;
  onRemove?: () => void;
  /** Say what's wrong, once the person tried to save. */
  showProblem: boolean;
}) {
  const title = TRIGGER_TITLES[draft.kind];
  const problem = showProblem ? triggerProblem(draft) : null;
  // A schedule says what's wrong with it where it says when it runs next.
  const saysSo = draft.kind === "schedule" && !checkCron(scheduleCron(draft.schedule)).ok;
  return (
    <EditorCard
      icon={cardIcon(draft.kind === "event" ? (eventSubject(draft) === "task" ? CheckmarkSquare02Icon : File01Icon) : TRIGGER_ICONS[draft.kind])}
      title={title}
      words={describeDraft(draft, folderName)}
      actions={onRemove ? <RemoveButton label={`Remove: ${title}`} onClick={onRemove} /> : null}
      problem={saysSo ? null : problem}
      isWrong={problem !== null}
    >
      {draft.kind === "schedule" ? (
        <ScheduleEditor draft={draft} onChange={onChange} />
      ) : draft.kind === "event" ? (
        <EventEditor draft={draft} folderName={folderName} onChange={onChange} />
      ) : draft.kind === "webhook" ? (
        <WebhookEditor draft={draft} />
      ) : draft.kind === "github" ? (
        <GithubEditor draft={draft} onChange={onChange} />
      ) : null}
    </EditorCard>
  );
}

function ScheduleEditor({ draft, onChange }: { draft: ScheduleTriggerDraft; onChange: (draft: TriggerDraft) => void }) {
  const { schedule } = draft;
  const set = (next: ScheduleDraft) => onChange({ ...draft, schedule: next });
  const cron = scheduleCron(schedule);
  const check = checkCron(cron);
  const next = useMemo(() => (check.ok ? nextLabels(nextTimes(cron, schedule.timeZone, new Date(), 3), schedule.timeZone) : []), [cron, schedule.timeZone, check.ok]);
  const zone = <TimeZonePicker value={schedule.timeZone} onChange={(timeZone) => set({ ...schedule, timeZone })} />;
  const minute = schedule.time.split(":")[1] ?? "00";
  const repeats = REPEAT_KINDS.map(({ kind, label }) => ({ value: kind, label }));
  const repeat = (kind: ScheduleDraft["repeat"]) => set(withRepeat(schedule, kind));
  return (
    <>
      <EditorLine label="Repeat">
        <Segmented label="Repeat" value={schedule.repeat} onChange={repeat} items={repeats} className="@max-[500px]/editor:hidden" />
        <span className="contents @min-[500px]/editor:hidden">
          <ChoiceMenu label="Repeat" value={schedule.repeat} onPick={repeat} items={repeats} />
        </span>
      </EditorLine>
      {schedule.repeat === "hours" ? (
        <EditorLine label="Every">
          <ChoiceMenu
            label="How many hours"
            value={String(schedule.everyHours)}
            items={HOUR_STEPS.map((step) => ({ value: String(step), label: step === 1 ? "hour" : `${step} hours` }))}
            onPick={(hours) => set({ ...schedule, everyHours: Number(hours) })}
          />
          <span className="flex items-center gap-1.5">
            <LineWords>at</LineWords>
            <InputGroup className="w-16">
              <InputGroupAddon>:</InputGroupAddon>
              <InputGroupInput
                aria-label="Minutes past the hour"
                inputMode="numeric"
                value={minute}
                onChange={(event) => {
                  const digits = event.target.value.replace(/\D/g, "").slice(-2);
                  set({ ...schedule, time: `00:${String(Math.min(59, Number(digits || "0"))).padStart(2, "0")}` });
                }}
              />
            </InputGroup>
            <LineWords>past</LineWords>
          </span>
          {zone}
        </EditorLine>
      ) : schedule.repeat === "cron" ? (
        <EditorLine label="Cron">
          <Input
            aria-label="Cron expression"
            value={schedule.cron}
            spellCheck={false}
            placeholder="0 9 * * 1-5"
            onChange={(event) => set({ ...schedule, cron: event.target.value })}
            aria-invalid={!check.ok && schedule.cron.trim().length > 0}
            className="w-44"
          />
          {zone}
          <LineWords className="text-xs">minute, hour, day, month, weekday</LineWords>
        </EditorLine>
      ) : (
        <>
          <EditorLine label="Days">
            <Days schedule={schedule} onToggle={(day) => set(toggleDay(schedule, day))} />
          </EditorLine>
          <EditorLine label="At">
            <TimeField value={schedule.time} onChange={(time) => time && set({ ...schedule, time })} />
            {zone}
          </EditorLine>
        </>
      )}
      <EditorLine label="Next">
        <LineWords role="status" className={cn("tabular-nums", !check.ok && "text-destructive")}>
          {!check.ok ? check.error : next.length ? nextList(next) : "Never in the next four years"}
        </LineWords>
      </EditorLine>
    </>
  );
}

/** "Mon 28, 8:38 AM, then Mon 4 and Mon 11". */
const nextList = ([first, ...then]: readonly string[]) => (then.length ? `${first}, then ${then.join(" and ")}` : first);

/** The days of the week, on one track, those it runs on raised as in a segmented choice. */
function Days({ schedule, onToggle }: { schedule: ScheduleDraft; onToggle: (day: number) => void }) {
  const on = schedule.repeat === "daily" ? [0, 1, 2, 3, 4, 5, 6] : schedule.repeat === "weekdays" ? [1, 2, 3, 4, 5] : schedule.days;
  return (
    <div role="group" aria-label="Days" className="flex h-[30px] w-full max-w-[216px] items-center gap-0.5 rounded-md bg-subtle p-[3px]">
      {WEEK.map(({ day, letter, long }) => {
        const isOn = on.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-pressed={isOn}
            aria-label={long}
            title={long}
            onClick={() => onToggle(day)}
            className={cn(
              "flex h-6 min-w-0 flex-1 items-center justify-center rounded-sm text-xs outline-none transition-colors",
              isOn ? "bg-segment text-foreground shadow-segment focus-visible:bg-segment-hover" : "text-muted-foreground hover:text-foreground focus-visible:bg-secondary-hover focus-visible:text-foreground",
            )}
          >
            {letter}
          </button>
        );
      })}
    </div>
  );
}

function EventEditor({ draft, folderName, onChange }: { draft: EventTriggerDraft; folderName: string; onChange: (draft: TriggerDraft) => void }) {
  const subject = eventSubject(draft);
  const ofBoth = draft.on.some((kind) => kind.startsWith("task.")) && draft.on.some((kind) => kind.startsWith("file."));
  const named = (kind: string, label: string) => (ofBoth ? `${kind.startsWith("task.") ? "task" : "file"} ${label}` : label);
  const kinds = ofBoth ? [...FILE_EVENTS, ...TASK_EVENTS] : subject === "task" ? TASK_EVENTS : FILE_EVENTS;
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
        <span>When a</span>
        <Segmented
          label="Files or tasks"
          value={subject}
          onChange={(value) => onChange(withSubject(draft, value))}
          items={[
            { value: "file", label: "file", icon: File01Icon },
            { value: "task", label: "task", icon: CheckmarkSquare02Icon },
          ]}
        />
        <span>is</span>
        <CheckMenu
          label="What happens to it"
          words={ofBoth ? draft.on.map((kind) => named(kind, kinds.find((entry) => entry.kind === kind)?.label ?? kind)).join(" or ") : eventVerbs(draft.on, [])}
          items={kinds.map(({ kind, label }) => ({ value: kind, label: named(kind, label), checked: draft.on.includes(kind) }))}
          onToggle={(kind) => onChange(toggleEvent(draft, kind))}
        />
        {draft.on.includes("task.status_changed") ? (
          <>
            <span>to</span>
            <CheckMenu
              label="Moved to"
              words={draft.statuses.length ? statusWords(draft.statuses) : "any status"}
              items={STATUS_CHOICES.map(({ status, label }) => ({ value: status, label, checked: draft.statuses.includes(status) }))}
              onToggle={(status) => onChange({ ...draft, statuses: draft.statuses.includes(status) ? draft.statuses.filter((entry) => entry !== status) : [...draft.statuses, status] })}
              none={{ label: "Any status", onPick: () => onChange({ ...draft, statuses: [] }) }}
            />
          </>
        ) : null}
        <span>in {folderName}, matching</span>
        <Input
          aria-label="Path, relative to the folder"
          value={draft.path}
          spellCheck={false}
          placeholder="anything"
          onChange={(event) => onChange({ ...draft, path: event.target.value })}
          className="w-44"
        />
      </div>
      <p className="text-xs text-muted-foreground">
        A path like <code>reports/**/*.csv</code>: <code>*</code> within a name, <code>**</code> any folders. What changes within a minute shares one run.
      </p>
    </>
  );
}

function GithubEditor({ draft, onChange }: { draft: GithubTriggerDraft; onChange: (draft: TriggerDraft) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="sr-only">What starts it</legend>
      {GITHUB_CHOICES.map(({ event, label }) => (
        <label key={event} className="flex min-h-7 w-fit items-center gap-2.5 text-sm text-foreground">
          <Checkbox checked={draft.on.includes(event)} onCheckedChange={() => onChange(toggleGithub(draft, event))} />
          {label}
        </label>
      ))}
      <p className="text-xs text-muted-foreground">On the pull requests of this folder's tasks. The run goes on with the task.</p>
    </fieldset>
  );
}

function WebhookEditor({ draft }: { draft: WebhookTriggerDraft }) {
  return draft.url ? (
    <>
      <code title={draft.url} className="min-w-0 truncate font-sans text-sm select-all">
        {draft.url}
      </code>
      <p className="text-xs text-muted-foreground">It keeps this address and its secret.</p>
    </>
  ) : (
    <p className="text-sm text-muted-foreground">Save to get its address and a signing secret. The secret is shown once, and what sends to it signs each request with it.</p>
  );
}
