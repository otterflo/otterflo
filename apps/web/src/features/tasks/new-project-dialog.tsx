import { useNavigate } from "@tanstack/react-router";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot";
import { Kbd } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { whoRef } from "@/features/people/people-rows";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { composing } from "@/lib/composing";
import { at } from "@/lib/links";
import { errorMessage } from "./api";
import { taskNumber } from "./board";
import { addedText, addFirstTasks, createdText, type AddedTasks, type FirstTask } from "./first-tasks";
import { DayChoice, NowhereToAdd, PersonChoice, TeamChoice, useTeamForNew } from "./new-choices";
import { useCreateProject, useCreateTask, useWorkspaceTasks } from "./queries";
import type { Project } from "./types";
import { ProjectIcon, TasksIcon } from "./work-icons";

/**
 * A new project: a folder in a team's folder with its page and its tasks. It shows what it will make, and
 * its first tasks are written right there. `opening` is another number each time it opens.
 */
export function NewProjectDialog({ open, opening, teamId, onClose }: { open: boolean; opening: number; teamId?: string; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="gap-3 sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
        </DialogHeader>
        <NewProject key={opening} asked={teamId} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function NewProject({ asked, onClose }: { asked?: string; onClose: () => void }) {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const createProject = useCreateProject(workspace.id);
  const createTask = useCreateTask(workspace.id);
  const [teamId, setTeamId] = useState(asked ?? null);
  const { teams, team, remember } = useTeamForNew(teamId);
  const [name, setName] = useState("");
  const [lead, setLead] = useState<TaskAssignee | null>({ type: "user", id: me.user.id, name: me.user.name });
  const [target, setTarget] = useState<string | null>(null);
  const [firstTasks, setFirstTasks] = useState<FirstTask[]>([]);
  const [draft, setDraft] = useState("");
  const [draftAssignee, setDraftAssignee] = useState<TaskAssignee | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const written = (): FirstTask[] => (draft.trim() ? [{ title: draft.trim(), assignee: draftAssignee && whoRef(draftAssignee) }] : []);

  async function submit() {
    if (!team || !name.trim() || busy) return;
    setBusy(true);
    setError(null);
    let project: Project;
    try {
      project = await createProject.mutateAsync({ teamId: team.id, name: name.trim(), lead: lead?.id ?? null, ...(target ? { targetDate: target } : {}) });
    } catch (cause) {
      setError(errorMessage(cause, "Couldn't create the project. Try again."));
      setBusy(false);
      return;
    }
    remember(team.id);
    const add = (task: FirstTask) => createTask.mutateAsync({ teamId: team.id, projectId: project.id, title: task.title, ...(task.assignee ? { assignee: task.assignee } : {}) });
    const asked = [...firstTasks, ...written()];
    const result = await addFirstTasks(asked, add);
    onClose();
    void navigate({ ...at.project(project), search: asked.length > 0 ? { tab: "tasks" } : {} });
    // The project is there whatever happened to its tasks, so what is missing gets another try from the message.
    const say = (result: AddedTasks, { title, description }: { title: string; description?: string }) =>
      result.failed.length === 0
        ? toast.success(title, { description })
        : toast.error(title, {
            description,
            duration: 20_000,
            action: {
              label: "Try again",
              onClick: () =>
                void addFirstTasks(
                  result.failed.map(({ task }) => task),
                  add,
                ).then((again) => say(again, addedText(project, again))),
            },
          });
    say(result, createdText(project, result));
  }

  if (teams.length === 0) {
    return (
      <>
        <NowhereToAdd what="projects" />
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
      <input
        autoFocus
        dir="auto"
        value={name}
        maxLength={100}
        onChange={(event) => setName(event.target.value)}
        placeholder="What is it called?"
        aria-label="Project name"
        className="h-10 w-full min-w-0 rounded-lg border border-input bg-field px-3 text-[15px] leading-6 font-medium text-foreground transition-colors outline-none placeholder:font-normal placeholder:text-muted-foreground focus-visible:border-border-focus"
      />
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <TeamChoice teams={teams} team={team} onPick={setTeamId} />
        <PersonChoice value={lead} onPick={setLead} noOne="No lead" what="Lead" says={(who) => (who === "You" ? "You lead" : `${who} leads`)} />
        <DayChoice day={target} onPick={setTarget} empty="Target date" says={(day) => (day === "Today" ? "Done today" : `Done by ${day}`)} />
      </div>
      <WhatItMakes
        team={team}
        name={name.trim() || "New project"}
        tasks={firstTasks}
        onRemove={(index) => setFirstTasks((tasks) => tasks.filter((_, at) => at !== index))}
        draft={draft}
        onDraft={setDraft}
        assignee={draftAssignee}
        onAssignee={setDraftAssignee}
        onAdd={() => {
          setFirstTasks((tasks) => [...tasks, ...written()]);
          setDraft("");
        }}
      />
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <span {...CUT} className="mr-auto min-w-0 truncate text-xs text-muted-foreground">
          {team?.isGeneral ? "Everyone in the workspace can open it" : `Everyone in ${team?.name ?? "the team"} can open it`}
        </span>
        <Button variant="outline" shortcut="escape" onClick={onClose}>
          Cancel
        </Button>
        <Button shortcut="mod+enter" disabled={!name.trim() || !team} loading={busy} onClick={() => void submit()}>
          Create project
        </Button>
      </DialogFooter>
    </>
  );
}

/** The folder and the files it will make, as Home shows them, with a line to write its first tasks at the end. */
function WhatItMakes({
  team,
  name,
  tasks,
  onRemove,
  draft,
  onDraft,
  assignee,
  onAssignee,
  onAdd,
}: {
  team: ReturnType<typeof useTeamForNew>["team"];
  name: string;
  tasks: readonly FirstTask[];
  onRemove: (index: number) => void;
  draft: string;
  onDraft: (title: string) => void;
  assignee: TaskAssignee | null;
  onAssignee: (who: TaskAssignee | null) => void;
  onAdd: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const all = useWorkspaceTasks(workspace.id);
  const field = useRef<HTMLInputElement>(null);
  const next = Math.max(0, ...(all.data ?? []).filter((task) => task.teamId === team?.id).map((task) => taskNumber(task.id)).filter((number) => number < Number.MAX_SAFE_INTEGER)) + 1;
  const idOf = (index: number) => (team?.key && all.data ? `${team.key}-${next + index} ` : "");

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.metaKey || event.ctrlKey || composing(event.nativeEvent)) return;
    event.preventDefault();
    if (draft.trim()) onAdd();
  }

  return (
    <section aria-label="What it makes" className="flex max-h-[40vh] min-w-0 flex-col overflow-y-auto rounded-xl bg-muted px-2 py-1.5">
      <Made icon={<TeamFolderSquare team={team} size={16} />} note={<Tag tone="blue">New folder</Tag>}>
        <span className="text-muted-foreground">{team?.name ?? "Team folder"} › Projects › </span>
        <span className="font-medium">{name}</span>
      </Made>
      <Made deep={1} icon={<ProjectIcon />} note="name, lead, target date">
        project.md
      </Made>
      <Made deep={1} icon={<TasksIcon className="size-4" />} note="one file per task">
        Tasks
      </Made>
      {tasks.map((task, index) => (
        <Made
          key={`${task.title}-${index}`}
          deep={2}
          icon={<TaskStatusIcon status="todo" className="size-3.5" />}
          note={
            <button
              type="button"
              aria-label={`Remove ${task.title}`}
              title="Remove"
              onClick={() => {
                onRemove(index);
                field.current?.focus();
              }}
              className="-mr-1 flex size-6 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
            >
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} className="size-3.5" aria-hidden />
            </button>
          }
        >
          {idOf(index)}
          {task.title}.md
        </Made>
      ))}
      <div className="flex min-h-8 min-w-0 shrink-0 items-center gap-2 pr-1.5 pl-11">
        <IconSlot icon={<TaskStatusIcon status="todo" className="size-3.5" />} size={16} />
        <input
          ref={field}
          dir="auto"
          value={draft}
          maxLength={200}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Add a first task"
          aria-label="First task"
          className="h-7 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        />
        <PersonChoice value={assignee} onPick={onAssignee} noOne="No one" what="Assignee" />
        <Kbd aria-hidden variant="quiet" size="sm" className={cn(!draft.trim() && "invisible")}>
          ↵
        </Kbd>
      </div>
    </section>
  );
}

/** A line of it, further in for each folder it is in. */
function Made({ icon, deep = 0, note, children }: { icon: PartIcon; deep?: 0 | 1 | 2; note?: ReactNode; children: ReactNode }) {
  return (
    <div className={cn("flex min-h-7 min-w-0 shrink-0 items-center gap-2 pr-1.5 text-sm text-foreground", ["pl-1", "pl-6", "pl-11"][deep])} onPointerEnter={showCutText}>
      <IconSlot icon={icon} size={16} />
      <span {...CUT} className="min-w-0 flex-1 truncate">
        {children}
      </span>
      {typeof note === "string" ? <span className="shrink-0 text-xs text-muted-foreground">{note}</span> : note}
    </div>
  );
}
