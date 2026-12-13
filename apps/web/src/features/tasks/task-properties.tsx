import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Input } from "@otterflo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import {
  TaskAssigneePill,
  TaskDuePill,
  TaskLabelsPill,
  TaskPriorityPill,
  TaskStatusPill,
} from "@otterflo/ui/components/property-pill";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import {
  Calendar03Icon,
  DashedLineCircleIcon,
  Flag02Icon,
  HashtagIcon,
  HugeiconsIcon,
  Tag01Icon,
  UserAdd01Icon,
  UserIcon,
  ViewIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { TASK_PRIORITIES, TASK_STATUSES, taskPriorityLabels, taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { agentDisplayName } from "@/lib/agents";
import { formatDay, lateBy, timeAgo, todayIso } from "./format";
import { tasksQuery } from "./queries";
import { AgentTile, PersonMark } from "./task-bits";
import { assigneeOf } from "./task-display";
import { isOverdue } from "./board";
import { ReviewerMenu, reviewerInput, showsReviewer } from "@/features/design/review/reviewer";
import type { TaskPriority, TaskStatus, TaskSummary, UpdateTaskInput } from "./types";

/*
 * A task's properties as pills (W16): status, priority, assignee, labels and due date. Each
 * opens its menu and saves on pick, with the version the page shows. A task file opened from
 * Files shows the same pills as rows under its title (W71a), or in one line above its raw text
 * (W71b). Who made the task follows them as plain text: it comes from the file's history, so
 * nobody changes it.
 */
export function TaskProperties({
  task,
  onChange,
  disabled,
  className,
  leading,
}: {
  task: TaskSummary;
  onChange: (input: UpdateTaskInput) => void;
  disabled?: boolean;
  className?: string;
  /** Before the pills, such as the task's ID (W71b). */
  leading?: ReactNode;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {leading}
      <StatusMenu status={task.status ?? "todo"} disabled={disabled} onPick={(status) => onChange({ status })} />
      <PriorityMenu priority={task.priority ?? "none"} disabled={disabled} onPick={(priority) => onChange({ priority })} />
      <AssigneeMenu task={task} disabled={disabled} onPick={(assignee) => onChange({ assignee })} />
      {/* Design requests (W109): who approves. Hidden on other tasks. */}
      <ReviewerMenu task={task} disabled={disabled} onPick={(reviewer) => onChange(reviewerInput(reviewer))} />
      <LabelsMenu task={task} disabled={disabled} onPick={(labels) => onChange({ labels })} />
      <DueMenu task={task} disabled={disabled} onPick={(due) => onChange({ due })} />
      <CreatedBy task={task} className="px-0.5" />
    </div>
  );
}

/** W71a: one row per property, its name and icon at the left, the pill at the right. */
export function TaskPropertyRows({
  task,
  onChange,
  disabled,
  className,
}: {
  task: TaskSummary;
  onChange: (input: UpdateTaskInput) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col", className)}>
      <PropertyRow icon={HashtagIcon} label="ID">
        <span className="text-sm font-medium text-muted-foreground">{task.id ?? "No ID yet"}</span>
      </PropertyRow>
      <PropertyRow icon={DashedLineCircleIcon} label="Status">
        <StatusMenu status={task.status ?? "todo"} disabled={disabled} onPick={(status) => onChange({ status })} />
      </PropertyRow>
      <PropertyRow icon={Flag02Icon} label="Priority">
        <PriorityMenu priority={task.priority ?? "none"} disabled={disabled} onPick={(priority) => onChange({ priority })} />
      </PropertyRow>
      <PropertyRow icon={UserIcon} label="Assignee">
        <AssigneeMenu task={task} disabled={disabled} onPick={(assignee) => onChange({ assignee })} />
      </PropertyRow>
      {showsReviewer(task) ? (
        <PropertyRow icon={ViewIcon} label="Reviewer">
          <ReviewerMenu task={task} disabled={disabled} onPick={(reviewer) => onChange(reviewerInput(reviewer))} />
        </PropertyRow>
      ) : null}
      <PropertyRow icon={Tag01Icon} label="Labels">
        <LabelsMenu task={task} disabled={disabled} onPick={(labels) => onChange({ labels })} />
      </PropertyRow>
      <PropertyRow icon={Calendar03Icon} label="Due">
        <DueMenu task={task} disabled={disabled} onPick={(due) => onChange({ due })} />
      </PropertyRow>
      {task.createdBy ? (
        <PropertyRow icon={UserAdd01Icon} label="Created by">
          <CreatedBy task={task} label={false} />
        </PropertyRow>
      ) : null}
    </div>
  );
}

/** "Alex Morgan", or "Otterflo for Alex Morgan" when an agent made the task for them. */
export function createdByName(by: NonNullable<TaskSummary["createdBy"]>): string {
  return by.agent ? `${agentDisplayName(by.agent)} for ${by.name}` : by.name;
}

/**
 * Who made the task and when ("Created by Alex Morgan · 2 hours ago"), from its file's first
 * version. Read-only, so plain text, never a pill; the exact time is in its tooltip.
 */
export function CreatedBy({
  task,
  label = true,
  stacked = false,
  className,
}: {
  task: TaskSummary;
  label?: boolean;
  /**
   * For narrow columns (the Properties panel): "Created by", who, and when, a line each, so a
   * long name ("Claude Code for Alex Morgan") isn't cut short for the time.
   */
  stacked?: boolean;
  className?: string;
}) {
  const by = task.createdBy;
  if (!by) return null;
  const name = createdByName(by);
  const when = task.createdAt ? timeAgo(task.createdAt) : "";
  const mark = by.agent ? <AgentTile size="xs" /> : <PersonMark name={by.name} />;
  const text = stacked ? (
    <span className={cn("flex min-w-0 flex-col gap-1 text-xs text-muted-foreground", className)}>
      {label ? <span>Created by</span> : null}
      <span className="flex min-w-0 items-center gap-1.5">
        {mark}
        <span className="truncate text-foreground">{name}</span>
      </span>
      {/* Under the name: past the 16px mark and its gap. */}
      {when ? <span className="pl-[22px]">{when}</span> : null}
    </span>
  ) : (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground", className)}>
      {label ? <span className="shrink-0">Created by</span> : null}
      {mark}
      <span className="truncate text-foreground">{name}</span>
      {when ? <span className="shrink-0">· {when}</span> : null}
    </span>
  );
  if (!task.createdAt) return text;
  const exact = new Date(task.createdAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  return (
    <Tooltip>
      <TooltipTrigger render={text} />
      <TooltipContent>Created {exact}</TooltipContent>
    </Tooltip>
  );
}

function PropertyRow({ icon, label, children }: { icon: IconSvgElement; label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 min-w-0 shrink-0 items-center [&>[data-slot=property-pill]]:min-w-0 [&>[data-slot=property-pill]]:shrink [&>[data-slot=property-pill]]:overflow-hidden">
      <span className="flex w-28 shrink-0 items-center gap-2 text-sm text-muted-foreground">
        <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        {label}
      </span>
      {children}
    </div>
  );
}

export function StatusMenu({
  status,
  disabled,
  onPick,
  pillClassName,
}: {
  status: TaskStatus;
  disabled?: boolean;
  onPick: (status: TaskStatus) => void;
  pillClassName?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={<TaskStatusPill status={status} className={pillClassName} aria-label={`Status: ${taskStatusLabels[status]}`} />} />
      <DropdownMenuContent className="w-48">
        <DropdownMenuRadioGroup value={status} onValueChange={(value) => value !== status && onPick(value as TaskStatus)}>
          {TASK_STATUSES.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}>
              <TaskStatusIcon status={option} className="size-3.5" />
              {taskStatusLabels[option]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PriorityMenu({
  priority,
  disabled,
  onPick,
  pillClassName,
}: {
  priority: TaskPriority;
  disabled?: boolean;
  onPick: (priority: TaskPriority) => void;
  pillClassName?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={<TaskPriorityPill priority={priority} className={pillClassName} aria-label={`Priority: ${taskPriorityLabels[priority]}`} />}
      />
      <DropdownMenuContent className="w-44">
        <DropdownMenuRadioGroup value={priority} onValueChange={(value) => value !== priority && onPick(value as TaskPriority)}>
          {TASK_PRIORITIES.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}>
              <TaskPriorityIcon priority={option} className="size-3.5" />
              {taskPriorityLabels[option]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const NOBODY = "none";

export function AssigneeMenu({
  task,
  disabled,
  onPick,
  pillClassName,
}: {
  task: TaskSummary;
  disabled?: boolean;
  onPick: (assignee: string | null) => void;
  pillClassName?: string;
}) {
  const { me, workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id));
  const assignee = assigneeOf(task);
  const value = task.assignee ? `${task.assignee.type}:${task.assignee.id}` : NOBODY;
  const people = useMemo(
    () => [...(members.data ?? [])].sort((a, b) => Number(b.userId === me.user.id) - Number(a.userId === me.user.id) || a.name.localeCompare(b.name)),
    [members.data, me.user.id],
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={<TaskAssigneePill assignee={assignee} className={pillClassName} aria-label={assignee ? `Assignee: ${assignee.name}` : "Assignee"} />}
      />
      <DropdownMenuContent className="max-h-72 w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Assign to</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={value}
            onValueChange={(next) => {
              if (next === value) return;
              onPick(next === NOBODY ? null : String(next));
            }}
          >
            {task.assignee?.type === "agent" && assignee ? (
              <DropdownMenuRadioItem value={value}>
                <AgentTile size="xs" />
                {assignee.name}
              </DropdownMenuRadioItem>
            ) : null}
            {people.map((member) => (
              <DropdownMenuRadioItem key={member.userId} value={`user:${member.userId}`}>
                <PersonMark name={member.name} />
                <span className="truncate">{member.userId === me.user.id ? `${member.name} (you)` : member.name}</span>
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuRadioItem value={NOBODY}>No one</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function LabelsMenu({
  task,
  disabled,
  onPick,
  pillClassName,
}: {
  task: TaskSummary;
  disabled?: boolean;
  onPick: (labels: string[]) => void;
  pillClassName?: string;
}) {
  const { workspace } = useActiveWorkspace();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const teamTasks = useQuery({ ...tasksQuery(workspace.id, { teamId: task.teamId ?? undefined }), enabled: open && Boolean(task.teamId) });
  const known = useMemo(() => {
    const labels = new Set<string>(task.labels);
    for (const item of teamTasks.data ?? []) for (const label of item.labels) labels.add(label);
    return [...labels].sort((a, b) => a.localeCompare(b));
  }, [task.labels, teamTasks.data]);

  const toggle = (label: string) => {
    const next = task.labels.includes(label) ? task.labels.filter((item) => item !== label) : [...task.labels, label];
    onPick(next);
  };

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const label = draft.trim().replace(/,/g, " ");
    if (!label || task.labels.includes(label)) return;
    onPick([...task.labels, label]);
    setDraft("");
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={disabled} render={<TaskLabelsPill labels={task.labels} className={pillClassName} aria-label="Labels" />} />
      <PopoverContent align="start" className="w-56 gap-1 p-1">
        <Input
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Add a label"
          aria-label="Add a label"
          maxLength={50}
          className="mb-0.5"
        />
        {known.length === 0 ? <p className="px-1.5 py-1 text-xs text-muted-foreground">Type a label and press ↵</p> : null}
        {known.map((label) => (
          <label
            key={label}
            className="flex h-[30px] cursor-default items-center gap-2 rounded-sm px-1.5 text-sm hover:bg-accent"
          >
            <Checkbox checked={task.labels.includes(label)} onCheckedChange={() => toggle(label)} />
            <span className="truncate">{label}</span>
          </label>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** YYYY-MM-DD for a day `days` from today. */
function dayFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return todayIso(date);
}

function nextMonday(): string {
  const date = new Date();
  const add = ((8 - date.getDay()) % 7) || 7;
  date.setDate(date.getDate() + add);
  return todayIso(date);
}

export function DueMenu({
  task,
  disabled,
  onPick,
  pillClassName,
}: {
  task: TaskSummary;
  disabled?: boolean;
  onPick: (due: string | null) => void;
  pillClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const overdue = isOverdue(task, todayIso());
  const pick = (due: string | null) => {
    setOpen(false);
    if (due !== task.due) onPick(due);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        render={
          <TaskDuePill
            due={formatDay(task.due)}
            overdue={overdue}
            late={overdue && task.due ? lateBy(task.due) : undefined}
            className={pillClassName}
            aria-label={task.due ? `Due ${formatDay(task.due)}` : "Due date"}
          />
        }
      />
      <PopoverContent align="start" className="w-56 gap-0.5 p-1">
        {[
          ["Today", dayFromToday(0)],
          ["Tomorrow", dayFromToday(1)],
          ["Next Monday", nextMonday()],
          ["In a week", dayFromToday(7)],
        ].map(([label, day]) => (
          <button
            key={label}
            type="button"
            className="flex h-[30px] items-center justify-between rounded-sm px-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
            onClick={() => pick(day!)}
          >
            {label}
            <span className="text-xs text-muted-foreground">{formatDay(day)}</span>
          </button>
        ))}
        <div className="mt-0.5 border-t border-border px-0.5 pt-1.5 pb-0.5">
          <Input
            type="date"
            aria-label="Pick a date"
            defaultValue={task.due ?? ""}
            onChange={(event) => {
              if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) pick(event.target.value);
            }}
          />
        </div>
        {task.due ? (
          <Button variant="ghost" size="sm" className="mt-0.5 justify-start" onClick={() => pick(null)}>
            Clear the date
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
