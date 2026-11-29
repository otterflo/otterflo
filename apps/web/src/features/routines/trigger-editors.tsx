import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Input } from "@otterflo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowDown01Icon,
  CheckmarkSquare02Icon,
  Clock01Icon,
  Delete02Icon,
  File01Icon,
  GlobeIcon,
  HugeiconsIcon,
  Search01Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import {
  checkCron,
  HOUR_STEPS,
  nextLabels,
  nextTimes,
  REPEAT_KINDS,
  scheduleCron,
  timeZones,
  toggleDay,
  WEEK,
  withRepeat,
  zoneCity,
  zoneOffsetLabel,
  type ScheduleDraft,
} from "./cron";
import { TRIGGER_ICONS } from "./bits";
import {
  describeDraft,
  eventSubject,
  FILE_EVENTS,
  STATUS_CHOICES,
  statusWords,
  TASK_EVENTS,
  toggleEvent,
  triggerProblem,
  withSubject,
  type EventTriggerDraft,
  type ScheduleTriggerDraft,
  type TriggerDraft,
  type WebhookTriggerDraft,
} from "./triggers";

/*
 * The trigger editors of the new routine form (W49): a schedule (presets, or cron, in a time
 * zone, with the next three times), a change in the routine's folder (files or tasks, which
 * changes, a path and, for tasks moved, which statuses) and a webhook (its URL and secret come
 * once the routine is saved).
 */

const TITLES: Record<TriggerDraft["kind"], string> = { schedule: "Schedule", event: "Event", webhook: "Webhook", plugin: "Plugin" };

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
  /** Show what's wrong once the person tried to save. */
  showProblem: boolean;
}) {
  const problem = showProblem ? triggerProblem(draft) : null;
  return (
    <div className={cn("flex flex-col overflow-hidden rounded-lg border bg-background", problem ? "border-destructive/50" : "border-border")}>
      <div className="flex h-10 items-center gap-2.5 px-3">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-sm border border-border bg-muted">
          <HugeiconsIcon icon={TRIGGER_ICONS[draft.kind]} strokeWidth={1.75} aria-hidden className="size-3.5" />
        </span>
        <span className="text-sm font-medium text-foreground">{TITLES[draft.kind]}</span>
        <span className="flex h-5 min-w-0 items-center truncate rounded-sm bg-tint px-1.5 text-xs font-medium text-tint-foreground">{describeDraft(draft, folderName)}</span>
        <span className="flex-1" />
        {onRemove ? (
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Remove this ${TITLES[draft.kind].toLowerCase()}`} onClick={onRemove} />}>
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
            </TooltipTrigger>
            <TooltipContent>Remove</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      <div className="border-t border-border">
        {draft.kind === "schedule" ? (
          <ScheduleEditor draft={draft} onChange={onChange} />
        ) : draft.kind === "event" ? (
          <EventEditor draft={draft} folderName={folderName} onChange={onChange} />
        ) : draft.kind === "webhook" ? (
          <WebhookEditor draft={draft} />
        ) : null}
      </div>
      {problem ? <p className="border-t border-destructive/20 bg-destructive/6 px-3 py-1.5 text-xs text-destructive">{problem}</p> : null}
    </div>
  );
}

function Row({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-9 items-center gap-3", className)}>
      <span className="w-12 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

/** A segmented control (the kit's segmented tabs): one choice on. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: ReactNode; disabled?: boolean; hint?: string }>;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(next as T)} className="gap-0">
      <TabsList aria-label={label}>
        {options.map((option) =>
          option.hint ? (
            <Tooltip key={option.value}>
              <TooltipTrigger render={<TabsTrigger value={option.value} disabled={option.disabled} className="[&_svg]:size-3.5" />}>{option.label}</TooltipTrigger>
              <TooltipContent>{option.hint}</TooltipContent>
            </Tooltip>
          ) : (
            <TabsTrigger key={option.value} value={option.value} disabled={option.disabled} className="[&_svg]:size-3.5">
              {option.label}
            </TabsTrigger>
          ),
        )}
      </TabsList>
    </Tabs>
  );
}

function ScheduleEditor({ draft, onChange }: { draft: ScheduleTriggerDraft; onChange: (draft: TriggerDraft) => void }) {
  const schedule = draft.schedule;
  const set = (next: ScheduleDraft) => onChange({ ...draft, schedule: next });
  const cron = scheduleCron(schedule);
  const check = checkCron(cron);
  const times = useMemo(() => (check.ok ? nextTimes(cron, schedule.timeZone, new Date(), 3) : []), [cron, schedule.timeZone, check.ok]);
  const labels = nextLabels(times, schedule.timeZone);
  const days = schedule.repeat === "daily" ? [0, 1, 2, 3, 4, 5, 6] : schedule.repeat === "weekdays" ? [1, 2, 3, 4, 5] : schedule.days;
  const minute = schedule.time.split(":")[1] ?? "00";
  return (
    <>
      <div className="flex flex-col gap-1 px-3 py-2">
        <Row label="Repeat">
          <Segmented label="Repeat" value={schedule.repeat} options={REPEAT_KINDS.map((kind) => ({ value: kind.kind, label: kind.label }))} onChange={(repeat) => set(withRepeat(schedule, repeat))} />
        </Row>
        {schedule.repeat === "daily" || schedule.repeat === "weekdays" || schedule.repeat === "weekly" ? (
          <>
            <Row label="Days">
              {WEEK.map((entry) => {
                const on = days.includes(entry.day);
                return (
                  <button
                    key={entry.day}
                    type="button"
                    aria-pressed={on}
                    aria-label={entry.long}
                    onClick={() => set(toggleDay(schedule, entry.day))}
                    className={cn(
                      "flex size-7 items-center justify-center rounded-md border text-xs font-medium outline-none",
                      on ? "border-primary/20 bg-tint text-tint-foreground hover:bg-tint-hover focus-visible:bg-tint-hover" : "border-border text-muted-foreground hover:bg-accent focus-visible:border-border-focus",
                    )}
                  >
                    {entry.letter}
                  </button>
                );
              })}
            </Row>
            <Row label="At">
              <TimeField value={schedule.time} onChange={(time) => set({ ...schedule, time })} />
              <TimeZonePicker value={schedule.timeZone} onChange={(timeZone) => set({ ...schedule, timeZone })} />
            </Row>
          </>
        ) : schedule.repeat === "hours" ? (
          <Row label="Every">
            <Select
              value={String(schedule.everyHours)}
              onValueChange={(value) => set({ ...schedule, everyHours: Number(value) })}
              items={Object.fromEntries(HOUR_STEPS.map((step) => [String(step), step === 1 ? "hour" : `${step} hours`]))}
            >
              <SelectTrigger aria-label="How many hours" className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HOUR_STEPS.map((step) => (
                  <SelectItem key={step} value={String(step)}>
                    {step === 1 ? "hour" : `${step} hours`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">at</span>
            <InputGroup className="w-20">
              <InputGroupAddon>:</InputGroupAddon>
              <InputGroupInput
                aria-label="Minutes past the hour"
                inputMode="numeric"
                value={minute}
                onChange={(event) => {
                  const digits = event.target.value.replace(/\D/g, "").slice(0, 2);
                  const value = Math.min(59, Number(digits || "0"));
                  set({ ...schedule, time: `00:${String(value).padStart(2, "0")}` });
                }}
              />
            </InputGroup>
            <span className="text-xs text-muted-foreground">past</span>
            <TimeZonePicker value={schedule.timeZone} onChange={(timeZone) => set({ ...schedule, timeZone })} />
          </Row>
        ) : (
          <Row label="Cron">
            <Input
              aria-label="Cron expression"
              value={schedule.cron}
              spellCheck={false}
              placeholder="0 9 * * 1-5"
              onChange={(event) => set({ ...schedule, cron: event.target.value })}
              aria-invalid={!check.ok && schedule.cron.trim().length > 0}
              className="w-44 font-mono text-xs"
            />
            <TimeZonePicker value={schedule.timeZone} onChange={(timeZone) => set({ ...schedule, timeZone })} />
            <span className="text-xs text-muted-foreground">minute, hour, day, month, weekday</span>
          </Row>
        )}
      </div>
      <div className="flex min-h-8.5 items-center gap-2 border-t border-border bg-muted/50 px-3 py-1.5">
        <span className="w-12 shrink-0 text-xs text-muted-foreground">Next</span>
        {check.ok ? (
          labels.length ? (
            labels.map((label) => (
              <span key={label} className="rounded-sm border border-border bg-background px-1.5 py-0.5 text-2xs font-medium text-foreground">
                {label}
              </span>
            ))
          ) : (
            <span className="text-xs text-muted-foreground">Never in the next four years</span>
          )
        ) : (
          <span className="text-xs text-destructive">{check.error}</span>
        )}
        <span className="flex-1" />
        {check.ok && schedule.repeat !== "cron" ? <code className="font-mono text-2xs text-muted-foreground">{cron}</code> : null}
      </div>
    </>
  );
}

function TimeField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <InputGroup className="w-28">
      <InputGroupAddon>
        <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} className="size-3.5" />
      </InputGroupAddon>
      <InputGroupInput
        type="time"
        aria-label="Time"
        value={value}
        step={300}
        onChange={(event) => event.target.value && onChange(event.target.value)}
        className="[&::-webkit-calendar-picker-indicator]:hidden"
      />
    </InputGroup>
  );
}

/** Where a schedule's clock is: a searchable list of every time zone, the place first. */
export function TimeZonePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const zones = useMemo(() => timeZones(), []);
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? zones.filter((zone) => zone.toLowerCase().replace(/_/g, " ").includes(q)) : zones;
    return list.slice(0, 200);
  }, [zones, query]);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            className="flex h-7 w-52 items-center gap-1.5 rounded-md border border-input bg-field pr-2 pl-2.5 text-sm text-foreground outline-none hover:bg-accent focus-visible:border-border-focus aria-expanded:border-border-focus"
          />
        }
      >
        <HugeiconsIcon icon={GlobeIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-left">{zoneCity(value)}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{zoneOffsetLabel(value)}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-1">
        <PopoverTitle className="sr-only">Time zone</PopoverTitle>
        <InputGroup className="mb-1">
          <InputGroupAddon>
            <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput autoFocus aria-label="Find a time zone" placeholder="London, New York, UTC" value={query} onChange={(event) => setQuery(event.target.value)} />
        </InputGroup>
        <div role="listbox" aria-label="Time zones" className="max-h-64 overflow-y-auto">
          {found.map((zone) => (
            <button
              key={zone}
              type="button"
              role="option"
              aria-selected={zone === value}
              onClick={() => {
                onChange(zone);
                setOpen(false);
              }}
              className="flex h-6.5 w-full items-center gap-2 rounded-sm px-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
            >
              <span className="w-4 shrink-0">{zone === value ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="size-4" /> : null}</span>
              <span className="min-w-0 flex-1 truncate">
                {zoneCity(zone)}
                <span className="text-muted-foreground"> · {zone.includes("/") ? zone.split("/")[0] : "Universal"}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{zoneOffsetLabel(zone)}</span>
            </button>
          ))}
          {found.length === 0 ? <p className="px-2 py-3 text-xs text-muted-foreground">No time zone by that name</p> : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function EventEditor({ draft, folderName, onChange }: { draft: EventTriggerDraft; folderName: string; onChange: (draft: TriggerDraft) => void }) {
  const subject = eventSubject(draft);
  const choices = subject === "task" ? TASK_EVENTS : FILE_EVENTS;
  const mixed = draft.on.some((kind) => kind.startsWith("task.")) && draft.on.some((kind) => kind.startsWith("file."));
  const shownKinds = mixed ? [...FILE_EVENTS, ...TASK_EVENTS] : choices;
  const moved = draft.on.includes("task.status_changed");
  const labelFor = (kind: string) => [...FILE_EVENTS, ...TASK_EVENTS].find((entry) => entry.kind === kind)?.label ?? kind;
  return (
    <div className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
        <span>When a</span>
        <Segmented
          label="Files or tasks"
          value={subject}
          options={[
            { value: "file", label: (<><HugeiconsIcon icon={File01Icon} strokeWidth={1.75} />file</>) },
            { value: "task", label: (<><HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.75} />task</>) },
          ]}
          onChange={(value) => onChange(withSubject(draft, value))}
        />
        <span>is</span>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className="flex h-7 items-center gap-1 rounded-md border border-input bg-field pr-1.5 pl-1.5 text-sm text-foreground outline-none hover:bg-accent focus-visible:border-border-focus aria-expanded:border-border-focus"
              />
            }
          >
            {draft.on.map((kind) => (
              <span key={kind} className="rounded-sm bg-muted px-1.5 py-0.5 text-xs text-foreground">
                {labelFor(kind)}
              </span>
            ))}
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{subject === "task" && !mixed ? "Tasks" : "Files"}</DropdownMenuLabel>
              {shownKinds.map((entry) => (
                <DropdownMenuCheckboxItem key={entry.kind} checked={draft.on.includes(entry.kind)} closeOnClick={false} onCheckedChange={() => onChange(toggleEvent(draft, entry.kind))}>
                  {entry.kind.startsWith("task.") && mixed ? `task ${entry.label}` : entry.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {moved ? (
          <>
            <span>to</span>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    className="flex h-7 items-center gap-1 rounded-md border border-input bg-field pr-1.5 pl-2 text-sm text-foreground outline-none hover:bg-accent focus-visible:border-border-focus aria-expanded:border-border-focus"
                  />
                }
              >
                {draft.statuses.length ? statusWords(draft.statuses) : "any status"}
                <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Moved to</DropdownMenuLabel>
                  {STATUS_CHOICES.map((choice) => (
                    <DropdownMenuCheckboxItem
                      key={choice.status}
                      checked={draft.statuses.includes(choice.status)}
                      closeOnClick={false}
                      onCheckedChange={(checked) =>
                        onChange({ ...draft, statuses: checked ? [...draft.statuses, choice.status] : draft.statuses.filter((status) => status !== choice.status) })
                      }
                    >
                      {choice.label}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuGroup>
                {draft.statuses.length ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuCheckboxItem checked={false} onCheckedChange={() => onChange({ ...draft, statuses: [] })}>
                        Any status
                      </DropdownMenuCheckboxItem>
                    </DropdownMenuGroup>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : null}
        <span>in {folderName}, matching</span>
        <Input
          aria-label="Path, relative to the folder"
          value={draft.path}
          spellCheck={false}
          placeholder="anything"
          onChange={(event) => onChange({ ...draft, path: event.target.value })}
          className="w-44 font-mono text-xs placeholder:font-sans"
        />
      </div>
      <p className="text-xs text-muted-foreground">
        A path like <code className="font-mono">reports/**/*.csv</code>: <code className="font-mono">*</code> within a name, <code className="font-mono">**</code> any folders. Changes in the next minute
        are gathered into one run.
      </p>
    </div>
  );
}

function WebhookEditor({ draft }: { draft: WebhookTriggerDraft }) {
  return (
    <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-muted-foreground">
      {draft.url ? (
        <>
          <code className="min-w-0 truncate rounded-sm border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-foreground">{draft.url}</code>
          <span className="shrink-0">keeps its URL and secret</span>
        </>
      ) : (
        <span>Save to get its URL and a signing secret. The secret is shown once; senders sign each request with it.</span>
      )}
    </div>
  );
}
