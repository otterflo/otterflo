import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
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
import { Kbd } from "@otterflo/ui/components/kbd";
import { Label } from "@otterflo/ui/components/label";
import { TaskAssigneePill, TaskPriorityPill, TaskStatusPill } from "@otterflo/ui/components/property-pill";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { File02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { ProjectIcon, ProjectsIcon, TasksIcon } from "./work-icons";
import { TASK_PRIORITIES, TASK_STATUSES, taskPriorityLabels, taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { readStored, writeStored } from "@/lib/local-storage";
import { at } from "@/lib/links";
import { useOpenItem } from "@/shell/use-open-item";
import { errorMessage } from "./api";
import { taskNumber } from "./board";
import { projectsQuery, tasksQuery, useCreateProject, useCreateTask } from "./queries";
import { PersonMark, TaskTeamSquare, useTaskTeams, type TaskTeam } from "./task-bits";
import { lastTeamKey, tasksUi, useTasksUi, type ComposerDefaults } from "./tasks-ui";
import type { TaskPriority, TaskStatus } from "./types";

/** The task dialogs: the quick composer (C) and New project (W19). Mounted once by the tasks layout. */
export function TaskDialogs() {
  const ui = useTasksUi();
  return (
    <>
      <QuickCreateDialog open={ui.quickCreate !== null} defaults={ui.quickCreate ?? {}} onClose={tasksUi.closeQuickCreate} />
      <CreateProjectDialog open={ui.createProject !== null} teamId={ui.createProject?.teamId} onClose={tasksUi.closeCreateProject} />
    </>
  );
}

const isString = (value: unknown): value is string => typeof value === "string";

/** The team a new task or project goes to: the one asked for, else the last one used, else the first. */
function useDefaultTeam(asked: string | undefined): { teams: TaskTeam[]; teamId: string | null; remember: (teamId: string) => void } {
  const { workspace } = useActiveWorkspace();
  const { teams } = useTaskTeams();
  const key = lastTeamKey(workspace.id);
  const last = readStored(key, "", isString);
  const teamId = (asked && teams.some((team) => team.id === asked) ? asked : null) ?? (teams.some((team) => team.id === last) ? last : null) ?? teams[0]?.id ?? null;
  return { teams, teamId, remember: (id) => writeStored(key, id) };
}

function TeamSelect({ teams, value, onChange, size = "sm" }: { teams: TaskTeam[]; value: string | null; onChange: (teamId: string) => void; size?: "sm" | "lg" }) {
  return (
    <Select value={value} onValueChange={(next) => next && onChange(String(next))}>
      <SelectTrigger size={size} aria-label="Team" className={cn(size === "lg" && "w-full")}>
        <SelectValue>
          {(id: string | null) => {
            const team = teams.find((item) => item.id === id);
            return team ? (
              <span className="flex min-w-0 items-center gap-1.5">
                <TaskTeamSquare team={team} size={size === "lg" ? 16 : 14} />
                <span className="truncate">{team.name}</span>
              </span>
            ) : (
              "Team"
            );
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {teams.map((team) => (
          <SelectItem key={team.id} value={team.id}>
            <TaskTeamSquare team={team} size={14} />
            {team.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Assignee as a small pill with its menu: people in the workspace, or no one. */
function AssigneeChoice({ value, onChange }: { value: string | null; onChange: (value: string | null) => void }) {
  const { me, workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id));
  const person = value ? members.data?.find((member) => `user:${member.userId}` === value) : undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <TaskAssigneePill
            size="sm"
            assignee={person ? { type: "user", id: person.userId, name: person.name } : null}
            aria-label={person ? `Assignee: ${person.name}` : "Assignee"}
          />
        }
      />
      <DropdownMenuContent className="max-h-64 w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Assign to</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={value ?? "none"} onValueChange={(next) => onChange(next === "none" ? null : String(next))}>
            {(members.data ?? []).map((member) => (
              <DropdownMenuRadioItem key={member.userId} value={`user:${member.userId}`}>
                <PersonMark name={member.name} />
                <span className="truncate">{member.userId === me.user.id ? `${member.name} (you)` : member.name}</span>
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuRadioItem value="none">No one</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The composer row (W19, "First tasks"; the same one opens with C): the status square, the title,
 * the assignee and ↵.
 */
function ComposerRow({
  title,
  onTitle,
  assignee,
  onAssignee,
  onSubmit,
  status = "todo",
  placeholder,
  autoFocus,
  busy,
}: {
  title: string;
  onTitle: (title: string) => void;
  assignee: string | null;
  onAssignee: (assignee: string | null) => void;
  onSubmit: () => void;
  status?: TaskStatus;
  placeholder: string;
  autoFocus?: boolean;
  busy?: boolean;
}) {
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (title.trim() && !busy) onSubmit();
    }
  }
  return (
    <div className="flex h-9 items-center gap-2 rounded-lg border border-input bg-field pr-1.5 pl-2.5 transition-colors focus-within:border-border-focus">
      <TaskStatusIcon status={status} className="size-3.5" />
      <input
        autoFocus={autoFocus}
        value={title}
        maxLength={200}
        onChange={(event) => onTitle(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label="Task title"
        className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
      />
      <AssigneeChoice value={assignee} onChange={onAssignee} />
      <Kbd aria-hidden variant="quiet" size="sm">
        ↵
      </Kbd>
    </div>
  );
}

function QuickCreateDialog({
  open,
  defaults,
  onClose,
}: {
  open: boolean;
  defaults: ComposerDefaults;
  onClose: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const create = useCreateTask(workspace.id);
  const { teams, teamId: defaultTeam, remember } = useDefaultTeam(defaults.teamId);
  const projects = useQuery({ ...projectsQuery(workspace.id), enabled: open });
  const [teamId, setTeamId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string>("none");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [showDescription, setShowDescription] = useState(false);
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [priority, setPriority] = useState<TaskPriority>("none");
  const [assignee, setAssignee] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Each opening starts from where it was opened.
  const opened = useRef(false);
  useEffect(() => {
    if (open && !opened.current) {
      setTeamId(defaults.teamId ?? defaultTeam);
      setProjectId(defaults.projectId ?? "none");
      setStatus(defaults.status ?? "todo");
      setTitle(defaults.title ?? "");
      setDescription(defaults.description ?? "");
      setShowDescription(Boolean(defaults.description));
      setPriority("none");
      setAssignee(null);
      setError(null);
    }
    opened.current = open;
  }, [open]);

  const team = teams.find((item) => item.id === (teamId ?? defaultTeam));
  const teamProjects = (projects.data ?? []).filter((project) => project.teamId === team?.id && project.status !== "completed" && project.status !== "canceled");

  async function submit(openAfter: boolean) {
    const name = title.trim();
    if (!name || !team || create.isPending) return;
    setError(null);
    try {
      const task = await create.mutateAsync({
        teamId: team.id,
        ...(projectId !== "none" ? { projectId } : {}),
        title: name,
        ...(description.trim() ? { description: description.trim() } : {}),
        status,
        priority,
        ...(assignee ? { assignee } : {}),
      });
      remember(team.id);
      // It opens where the tab is (shell/open-item.ts): its task page in Files, else in Tasks.
      const openTask = () => opener.open({ kind: "task", id: task.id!, title: task.title, file: task.nodeId ? { id: task.nodeId, name: task.path.split("/").pop() ?? null } : undefined });
      if (openAfter && task.id) {
        onClose();
        openTask();
        return;
      }
      setTitle("");
      setDescription("");
      toast.success(`Created ${task.id ?? name}`, {
        description: name,
        action: task.id ? { label: "Open", onClick: openTask } : undefined,
      });
    } catch (cause) {
      setError(errorMessage(cause, "Couldn't create the task. Try again."));
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="gap-3.5 sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription>Save the task in a team folder or a project.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-1.5">
          <TeamSelect
            teams={teams}
            value={team?.id ?? null}
            onChange={(id) => {
              setTeamId(id);
              setProjectId("none");
            }}
          />
          <Select value={projectId} onValueChange={(next) => setProjectId(String(next ?? "none"))}>
            <SelectTrigger size="sm" aria-label="Project">
              <SelectValue>
                {(value: string) => {
                  const project = teamProjects.find((item) => item.id === value);
                  return (
                    <span className="flex min-w-0 items-center gap-1.5">
                      {project ? <ProjectIcon project={project} size="xs" /> : <ProjectsIcon className="size-3.5 text-muted-foreground" />}
                      <span className="truncate">{value === "none" ? "No project" : (project?.name ?? "Project")}</span>
                    </span>
                  );
                }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No project</SelectItem>
              {teamProjects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  <ProjectIcon project={project} size="xs" />
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <ComposerRow
          autoFocus
          title={title}
          onTitle={setTitle}
          status={status}
          assignee={assignee}
          onAssignee={setAssignee}
          onSubmit={() => void submit(false)}
          placeholder="Task title"
          busy={create.isPending}
        />
        {showDescription ? (
          <textarea
            // A drafted description opens with the dialog: the title keeps the focus then.
            autoFocus={!defaults.description}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What should be done? Markdown works: - [ ] makes a checklist."
            aria-label="Description"
            className="field-sizing-content min-h-[88px] w-full resize-none rounded-lg border border-input bg-field px-2.5 py-2 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-border-focus"
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger render={<TaskStatusPill size="sm" status={status} aria-label={`Status: ${taskStatusLabels[status]}`} />} />
            <DropdownMenuContent className="w-44">
              <DropdownMenuRadioGroup value={status} onValueChange={(value) => setStatus(value as TaskStatus)}>
                {TASK_STATUSES.map((option) => (
                  <DropdownMenuRadioItem key={option} value={option}>
                    <TaskStatusIcon status={option} className="size-3.5" />
                    {taskStatusLabels[option]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger render={<TaskPriorityPill size="sm" priority={priority} aria-label={`Priority: ${taskPriorityLabels[priority]}`} />} />
            <DropdownMenuContent className="w-44">
              <DropdownMenuRadioGroup value={priority} onValueChange={(value) => setPriority(value as TaskPriority)}>
                {TASK_PRIORITIES.map((option) => (
                  <DropdownMenuRadioItem key={option} value={option}>
                    <TaskPriorityIcon priority={option} className="size-3.5" />
                    {taskPriorityLabels[option]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {showDescription ? null : (
            <Button size="sm" variant="ghost" onClick={() => setShowDescription(true)}>
              <HugeiconsIcon icon={File02Icon} strokeWidth={1.75} data-icon="inline-start" />
              Add a description
            </Button>
          )}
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
      </DialogContent>
    </Dialog>
  );
}

interface FirstTask {
  title: string;
  assignee: string | null;
}

/** New project (W19): a folder in the team's folder with project.md and tasks/, and its first tasks. */
function CreateProjectDialog({ open, teamId: askedTeam, onClose }: { open: boolean; teamId?: string; onClose: () => void }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const createProject = useCreateProject(workspace.id);
  const createTask = useCreateTask(workspace.id);
  const { teams, teamId: defaultTeam, remember } = useDefaultTeam(askedTeam);
  const members = useQuery({ ...membersQuery(workspace.id), enabled: open });
  const [name, setName] = useState("");
  const [teamId, setTeamId] = useState<string | null>(null);
  const [lead, setLead] = useState<string>("none");
  const [target, setTarget] = useState("");
  const [draft, setDraft] = useState("");
  const [draftAssignee, setDraftAssignee] = useState<string | null>(null);
  const [firstTasks, setFirstTasks] = useState<FirstTask[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const opened = useRef(false);
  useEffect(() => {
    if (open && !opened.current) {
      setName("");
      setTeamId(askedTeam ?? defaultTeam);
      setLead(me.user.id);
      setTarget("");
      setDraft("");
      setDraftAssignee(null);
      setFirstTasks([]);
      setError(null);
    }
    opened.current = open;
  }, [open]);

  const team = teams.find((item) => item.id === (teamId ?? defaultTeam));
  const teamTasks = useQuery({ ...tasksQuery(workspace.id, { teamId: team?.id }), enabled: open && Boolean(team) });
  const nextNumber = useMemo(() => {
    const numbers = (teamTasks.data ?? []).map((task) => taskNumber(task.id)).filter((value) => value < Number.MAX_SAFE_INTEGER);
    return numbers.length ? Math.max(...numbers) + 1 : 1;
  }, [teamTasks.data]);
  const key = team?.key ?? "";
  const folderName = name.trim() || "New project";

  const addDraft = () => {
    const title = draft.trim();
    if (!title) return;
    setFirstTasks((tasks) => [...tasks, { title, assignee: draftAssignee }]);
    setDraft("");
  };

  async function submit() {
    if (!team || !name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const project = await createProject.mutateAsync({
        teamId: team.id,
        name: name.trim(),
        lead: lead === "none" ? null : lead,
        ...(target ? { targetDate: target } : {}),
      });
      remember(team.id);
      const pending = draft.trim() ? [...firstTasks, { title: draft.trim(), assignee: draftAssignee }] : firstTasks;
      for (const task of pending) {
        await createTask.mutateAsync({ teamId: team.id, projectId: project.id, title: task.title, ...(task.assignee ? { assignee: task.assignee } : {}) });
      }
      onClose();
      toast.success(`Created ${project.name}`, { description: `The folder ${project.path} is ready.` });
      void navigate({ ...at.project(project), search: pending.length ? { tab: "tasks" } : {} });
    } catch (cause) {
      setError(errorMessage(cause, "Couldn't create the project. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="gap-3.5 sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>Keep tasks and files together in a team folder.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="project-name" className="text-xs font-medium">
            Name
          </Label>
          <Input id="project-name" size="lg" autoFocus value={name} maxLength={100} onChange={(event) => setName(event.target.value)} placeholder="Partner webinars" />
        </div>

        <div className="flex gap-2.5">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">Team folder</span>
            <TeamSelect teams={teams} value={team?.id ?? null} onChange={setTeamId} size="lg" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">Lead</span>
            <Select value={lead} onValueChange={(next) => setLead(String(next ?? "none"))}>
              <SelectTrigger size="lg" className="w-full" aria-label="Lead">
                <SelectValue>
                  {(value: string) => {
                    const member = members.data?.find((item) => item.userId === value);
                    return member ? (
                      <span className="flex min-w-0 items-center gap-1.5">
                        <PersonMark name={member.name} />
                        <span className="truncate">{member.name}</span>
                      </span>
                    ) : (
                      "No lead"
                    );
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(members.data ?? []).map((member) => (
                  <SelectItem key={member.userId} value={member.userId}>
                    <PersonMark name={member.name} />
                    {member.name}
                  </SelectItem>
                ))}
                <SelectItem value="none">No lead</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex w-[124px] shrink-0 flex-col gap-1.5">
            <Label htmlFor="project-target" className="text-xs font-medium">
              Target
            </Label>
            <Input id="project-target" size="lg" type="date" value={target} onChange={(event) => setTarget(event.target.value)} />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground">Creates</span>
          <div className="flex flex-col gap-px rounded-lg border border-border bg-sidebar p-1.5">
            <div className="flex h-[26px] items-center gap-1.5 pr-1.5 pl-1">
              <ProjectIcon />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                <span className="font-normal text-muted-foreground">{team?.name ?? "Team"} / Projects / </span>
                {folderName}
              </span>
              <span className="flex h-[18px] items-center rounded-sm bg-tint px-1.5 text-2xs font-medium text-tint-foreground">New folder</span>
            </div>
            <div className="flex h-[26px] items-center gap-1.5 pr-1.5 pl-6">
              <ProjectIcon />
              <span className="flex-1 text-sm text-foreground">project.md</span>
              <span className="text-xs text-muted-foreground">name, lead, target</span>
            </div>
            <div className="flex h-[26px] items-center gap-1.5 pr-1.5 pl-6">
              <TasksIcon className="text-muted-foreground" />
              <span className="flex-1 text-sm text-foreground">Tasks</span>
              <span className="text-xs text-muted-foreground">one file per task</span>
            </div>
            {firstTasks.map((task, index) => (
              <div key={`${task.title}-${index}`} className="flex h-[26px] items-center gap-1.5 pr-1.5 pl-11">
                <TaskStatusIcon status="todo" className="size-3.5" />
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                  {key ? `${key}-${nextNumber + index} ` : ""}
                  {task.title}.md
                </span>
                <button
                  type="button"
                  className="rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline focus-visible:underline-offset-4"
                  onClick={() => setFirstTasks((tasks) => tasks.filter((_, i) => i !== index))}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="flex-1 text-xs font-medium text-foreground">First tasks</span>
            <span className="text-xs text-muted-foreground">Same composer as C, anywhere</span>
          </div>
          <ComposerRow
            title={draft}
            onTitle={setDraft}
            assignee={draftAssignee}
            onAssignee={setDraftAssignee}
            onSubmit={addDraft}
            placeholder="Add a first task"
          />
        </div>

        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}

        <DialogFooter>
          <span className="mr-auto truncate text-xs text-muted-foreground">
            {team?.isGeneral ? "Everyone in the workspace can open it" : `Everyone in ${team?.name ?? "the team"} can open it`}
          </span>
          <Button variant="outline" shortcut="escape" onClick={onClose}>
            Cancel
          </Button>
          <Button shortcut="mod+enter" disabled={!name.trim() || !team} loading={busy} onClick={() => void submit()}>
            Create project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
