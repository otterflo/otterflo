import { useEffect, useMemo, useState, type KeyboardEvent, type ReactElement } from "react";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Input } from "@otterflo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { TASK_PRIORITIES, TASK_STATUSES, taskPriorityLabels, taskStatusLabels, type TaskAssignee } from "@otterflo/ui/lib/tasks";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { composing } from "@/lib/composing";
import { PersonMenu } from "@/features/people/person-menu";
import { whoRef, type Who } from "@/features/people/people-rows";
import { useWorkspaceTasks } from "./queries";
import type { TaskPriority, TaskStatus } from "./types";

/*
 * The menus that change one thing about a task. The button each opens from comes from where it stands:
 * the facts under an open task's title, the values under More, the box for a new task. A date has its own
 * (date-menu.tsx).
 */

interface TaskMenuProps<Value, Picked = Value> {
  value: Value;
  /** Not called for what is chosen already. */
  onPick: (picked: Picked) => void;
  /** The button it opens from. It says what is chosen. */
  trigger: ReactElement;
  disabled?: boolean;
}

/** All six. A file whose status doesn't read has none of them chosen. */
export function StatusMenu({ value, onPick, trigger, disabled }: TaskMenuProps<TaskStatus | null, TaskStatus>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={trigger} />
      <DropdownMenuContent className="w-48">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => next !== value && onPick(next as TaskStatus)}>
          {TASK_STATUSES.map((status) => (
            <DropdownMenuRadioItem key={status} value={status} closeOnClick>
              <TaskStatusIcon status={status} className="size-3.5" />
              {taskStatusLabels[status]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PriorityMenu({ value, onPick, trigger, disabled }: TaskMenuProps<TaskPriority>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} render={trigger} />
      <DropdownMenuContent className="w-44">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => next !== value && onPick(next as TaskPriority)}>
          {TASK_PRIORITIES.map((priority) => (
            <DropdownMenuRadioItem key={priority} value={priority} closeOnClick>
              <TaskPriorityIcon priority={priority} className="size-3.5" />
              {taskPriorityLabels[priority]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Who a task is with, as the API takes it: `user:<id>`, or null. An agent gets one with "Start with an agent", so only the one that has it is in the list. */
export function AssigneeMenu({ value, onPick, trigger, disabled }: TaskMenuProps<Who | null, string | null>) {
  return <PersonMenu label="Assign to" value={value} onPick={(who: TaskAssignee | null) => onPick(who && whoRef(who))} trigger={trigger} disabled={disabled} />;
}

/** Who looks at it when it's done, as the API takes it: `user:<id>`, or null. */
export function ReviewerMenu({ value, onPick, trigger, disabled }: TaskMenuProps<Who | null, string | null>) {
  return <PersonMenu label="Who reviews it" value={value} onPick={(who: TaskAssignee | null) => onPick(who && whoRef(who))} trigger={trigger} disabled={disabled} />;
}

/** The most a task takes. */
const MOST_LABELS = 20;

/** What a typed label is called: its known spelling, or the words without what a list in a file can't hold. */
export function labelFor(typed: string, known: readonly string[]): string {
  const label = typed.replace(/[,\s]+/g, " ").trim();
  return known.find((name) => name.toLowerCase() === label.toLowerCase()) ?? label;
}

/** Labels: the ones its team uses, with a check at this task's, and a line to type a new one, which narrows the list too. */
export function LabelsMenu({ value, teamId, onPick, trigger, disabled }: TaskMenuProps<readonly string[], string[]> & { teamId: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={disabled} render={trigger} />
      <PopoverContent align="start" className="w-60 gap-1 overflow-hidden p-1">
        {open ? <LabelChoices value={value} teamId={teamId} onPick={onPick} /> : null}
      </PopoverContent>
    </Popover>
  );
}

function LabelChoices({ value, teamId, onPick }: Pick<TaskMenuProps<readonly string[], string[]>, "value" | "onPick"> & { teamId: string | null }) {
  const { workspace } = useActiveWorkspace();
  const tasks = useWorkspaceTasks(workspace.id);
  const [draft, setDraft] = useState("");
  // Each check counts at once, also while the one before is still being saved.
  const [picked, setPicked] = useState<readonly string[]>(value);
  useEffect(() => setPicked(value), [value]);
  const known = useMemo(() => {
    const labels = new Set<string>(value);
    for (const task of tasks.data ?? []) if (task.teamId === teamId) for (const label of task.labels) labels.add(label);
    return [...labels].sort((a, b) => a.localeCompare(b));
  }, [value, teamId, tasks.data]);
  const label = labelFor(draft, known);
  const shown = label ? known.filter((name) => name.toLowerCase().includes(label.toLowerCase())) : known;
  const full = picked.length >= MOST_LABELS;

  const pick = (next: string[]) => {
    setPicked(next);
    onPick(next);
  };
  const toggle = (name: string) => pick(picked.includes(name) ? picked.filter((item) => item !== name) : [...picked, name]);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || composing(event.nativeEvent)) return;
    event.preventDefault();
    if (!label || full) return;
    if (!picked.includes(label)) pick([...picked, label]);
    setDraft("");
  }

  return (
    <>
      <Input autoFocus value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} placeholder="Add a label" aria-label="Add a label" maxLength={50} className="mb-0.5 shrink-0" />
      <div className="flex min-h-0 flex-col overflow-y-auto">
        {shown.map((name) => (
          <label key={name} className="flex min-h-[30px] shrink-0 cursor-default items-center gap-2 rounded-sm px-1.5 text-sm hover:bg-accent" onPointerEnter={showCutText}>
            <Checkbox checked={picked.includes(name)} disabled={full && !picked.includes(name)} onCheckedChange={() => toggle(name)} />
            <span {...CUT} className="min-w-0 truncate">
              {name}
            </span>
          </label>
        ))}
      </div>
      {full ? <p className="px-1.5 py-1 text-xs text-muted-foreground">A task takes {MOST_LABELS} labels</p> : label && !known.includes(label) ? <p className="px-1.5 py-1 text-xs text-muted-foreground">Press ↵ to add “{label}”</p> : null}
      {!label && known.length === 0 ? <p className="px-1.5 py-1 text-xs text-muted-foreground">Type a label and press ↵</p> : null}
    </>
  );
}
