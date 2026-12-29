import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { taskPriorityLabels, taskStatusLabels, type TaskAssignee } from "@otterflo/ui/lib/tasks";
import { whoRef } from "@/features/people/people-rows";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { composing } from "@/lib/composing";
import { tabWords } from "@/lib/tab-words";
import { useOpenItem } from "@/shell/use-open-item";
import { errorMessage } from "./api";
import { projectsQuery, useCreateTask } from "./queries";
import { PriorityMenu, StatusMenu } from "./task-menus";
import { DayChoice, NowhereToAdd, PersonChoice, TeamChoice, useTeamForNew } from "./new-choices";
import type { ComposerDefaults } from "./tasks-ui";
import type { Project, TaskPriority, TaskStatus } from "./types";
import { ProjectIcon, ProjectsIcon } from "./work-icons";

/**
 * A new task, from "New task", a column's + or C on any screen. ↵ in the title adds it and keeps the box
 * for the next one, with everything but the words left as it was. ⌘↵ adds it and opens it. `opening` is
 * another number each time it opens, so it starts anew from where it was opened.
 */
export function NewTaskDialog({ open, opening, defaults, onClose }: { open: boolean; opening: number; defaults: ComposerDefaults; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="gap-3 sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
        </DialogHeader>
        <NewTask key={opening} defaults={defaults} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function NewTask({ defaults, onClose }: { defaults: ComposerDefaults; onClose: () => void }) {
  const { me, workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const create = useCreateTask(workspace.id);
  const projects = useQuery(projectsQuery(workspace.id));
  const [teamId, setTeamId] = useState(defaults.teamId ?? null);
  const { teams, team, remember } = useTeamForNew(teamId);
  const [projectId, setProjectId] = useState(defaults.projectId ?? null);
  // The words stay for the next time it opens. A task that comes with words of its own leaves them there.
  const keeps = defaults.title === undefined && defaults.description === undefined;
  const [title, setTitle] = useKeptState(keeps ? "new-task.title" : null, defaults.title ?? "");
  const [description, setDescription] = useKeptState(keeps ? "new-task.description" : null, defaults.description ?? "");
  const [status, setStatus] = useState<TaskStatus>(defaults.status ?? "todo");
  const [priority, setPriority] = useState<TaskPriority>("none");
  const [assignee, setAssignee] = useState<TaskAssignee | null>(defaults.mine ? { type: "user", id: me.user.id, name: me.user.name || me.user.email } : null);
  const [due, setDue] = useState(defaults.due ?? null);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const openProjects = (projects.data ?? []).filter((project) => project.teamId === team?.id && project.status !== "completed" && project.status !== "canceled");
  const project = openProjects.find(({ id }) => id === projectId);

  async function submit(openAfter: boolean) {
    const name = title.trim();
    if (!name || !team || create.isPending) return;
    setError(null);
    try {
      const task = await create.mutateAsync({
        teamId: team.id,
        ...(projectId ? { projectId } : {}),
        title: name,
        ...(description.trim() ? { description: description.trim() } : {}),
        status,
        priority,
        ...(assignee ? { assignee: whoRef(assignee) } : {}),
        ...(due ? { due } : {}),
      });
      remember(team.id);
      // It opens where the tab is (shell/open-item.ts): its task page in Files, else in Tasks.
      const openTask = () => opener.open({ kind: "task", id: task.id!, title: task.title, file: task.nodeId ? { id: task.nodeId, name: task.path.split("/").pop() ?? null } : undefined });
      setTitle("");
      setDescription("");
      if (openAfter && task.id) {
        onClose();
        openTask();
        return;
      }
      field.current?.focus();
      toast.success(`Created ${task.id ?? name}`, {
        description: name,
        action: task.id ? { label: "Open", onClick: openTask } : undefined,
      });
    } catch (cause) {
      setError(errorMessage(cause, "Couldn't create the task. Try again."));
    }
  }

  if (teams.length === 0) {
    return (
      <>
        <NowhereToAdd what="tasks" />
        <DialogFooter>
          <Button variant="outline" shortcut="escape" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <TeamChoice
          teams={teams}
          team={team}
          onPick={(id) => {
            setTeamId(id);
            setProjectId(null);
          }}
        />
        <ProjectChoice projects={openProjects} project={project} unknown={Boolean(projectId) && !project} onPick={setProjectId} />
      </div>
      <Words titleField={field} title={title} onTitle={setTitle} description={description} onDescription={setDescription} onEnter={() => void submit(false)} />
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <StatusMenu
          value={status}
          onPick={setStatus}
          trigger={
            <ChoiceButton icon={<TaskStatusIcon status={status} className="size-3.5" />} aria-label={`Status: ${taskStatusLabels[status]}`}>
              {taskStatusLabels[status]}
            </ChoiceButton>
          }
        />
        <PersonChoice value={assignee} onPick={setAssignee} noOne="No one" what="Assignee" />
        <DayChoice day={due} onPick={setDue} empty="Due date" />
        <PriorityMenu
          value={priority}
          onPick={setPriority}
          trigger={
            <ChoiceButton
              variant={priority === "none" ? "ghost" : "default"}
              icon={<TaskPriorityIcon priority={priority === "none" ? "medium" : priority} className="size-3.5" />}
              aria-label={`Priority: ${taskPriorityLabels[priority]}`}
            >
              {priority === "none" ? "Priority" : taskPriorityLabels[priority]}
            </ChoiceButton>
          }
        />
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <span className="mr-auto text-xs text-muted-foreground">↵ adds it and keeps this open</span>
        <Button variant="outline" shortcut="escape" onClick={onClose}>
          Cancel
        </Button>
        <Button shortcut="mod+enter" disabled={!title.trim() || !team} loading={create.isPending} onClick={() => void submit(true)}>
          Create
        </Button>
      </DialogFooter>
    </>
  );
}

/** What is typed, kept under `key` until it is empty (lib/tab-words.ts); only for as long as the box is there without one. */
function useKeptState(key: string | null, initial: string): [string, (words: string) => void] {
  const [words, setWords] = useState(() => (key ? tabWords.get(key) : null) ?? initial);
  return [
    words,
    (next) => {
      setWords(next);
      if (key) tabWords.set(key, next || null);
    },
  ];
}

/** What has to be done, and more about it under it, in one box. */
function Words({
  titleField,
  title,
  onTitle,
  description,
  onDescription,
  onEnter,
}: {
  titleField: RefObject<HTMLInputElement | null>;
  title: string;
  onTitle: (title: string) => void;
  description: string;
  onDescription: (description: string) => void;
  onEnter: () => void;
}) {
  const more = useRef<HTMLTextAreaElement>(null);
  useEffect(() => (more.current ? growWithWords(more.current) : undefined), [description]);
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.metaKey || event.ctrlKey || composing(event.nativeEvent)) return;
    event.preventDefault();
    onEnter();
  }
  return (
    <div className="flex flex-col rounded-lg border border-input bg-field transition-colors focus-within:border-border-focus">
      <input
        ref={titleField}
        autoFocus
        dir="auto"
        value={title}
        maxLength={200}
        onChange={(event) => onTitle(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="What needs to be done?"
        aria-label="Task title"
        className="h-10 w-full min-w-0 bg-transparent px-3 pt-1 text-[15px] leading-6 font-medium text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground"
      />
      <textarea
        ref={more}
        dir="auto"
        value={description}
        onChange={(event) => onDescription(event.target.value)}
        placeholder="More about it. Markdown works: - [ ] makes a checklist."
        aria-label="Description"
        className="field-sizing-content max-h-[40vh] min-h-[72px] w-full resize-none bg-transparent px-3 pt-0.5 pb-3 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
      />
    </div>
  );
}

function ProjectChoice({ projects, project, unknown, onPick }: { projects: readonly Project[]; project: Project | undefined; unknown: boolean; onPick: (projectId: string | null) => void }) {
  const name = project?.name ?? (unknown ? "Project" : "No project");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <ChoiceButton variant={project || unknown ? "default" : "ghost"} icon={project ? <ProjectIcon project={project} size="xs" /> : <ProjectsIcon className="size-3.5" />} aria-label={`Project: ${name}`}>
            {name}
          </ChoiceButton>
        }
      />
      <DropdownMenuContent className="max-h-[min(22rem,var(--available-height))] w-60">
        <DropdownMenuRadioGroup value={project?.id ?? ""} onValueChange={(id) => id !== (project?.id ?? "") && onPick(id ? String(id) : null)}>
          <DropdownMenuRadioItem value="" closeOnClick>
            <ProjectsIcon className="size-4" />
            No project
          </DropdownMenuRadioItem>
          {projects.map((choice) => (
            <DropdownMenuRadioItem key={choice.id} value={choice.id} label={choice.name} closeOnClick onPointerEnter={showCutText}>
              <ProjectIcon project={choice} size="sm" />
              <span {...CUT} className="min-w-0 truncate">
                {choice.name}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
