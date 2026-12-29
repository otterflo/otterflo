import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Face } from "@otterflo/ui/components/face";
import { Fact, factLook } from "@otterflo/ui/components/fact";
import { FactList } from "@otterflo/ui/components/fact-list";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { ArrowRight01Icon, Calendar03Icon } from "@otterflo/ui/lib/icons";
import { taskPriorityLabels, taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { FolderMark } from "@/features/files/folder-mark";
import { Nobody } from "@/features/people/person-menu";
import { StartedFrom } from "@/features/swarms/task-lines";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { useView } from "@/lib/theme/view";
import { momentTitle, pageTime } from "@/lib/time";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { OpenLink } from "@/shell/open-link";
import { DateMenu } from "./date-menu";
import { taskDesignsQuery } from "./design-links";
import { baseName, firstName, folderLabel, formatDay } from "./format";
import { DesignPicker } from "./task-designs";
import { assigneeOf, dueOf, isSubagentTask, reviewerOf, workerOf } from "./task-display";
import { TaskFace, useTaskLook, whoInFull, type TaskLook } from "./task-look";
import { AssigneeMenu, LabelsMenu, PriorityMenu, ReviewerMenu, StatusMenu } from "./task-menus";
import type { Project, TaskSummary, UpdateTaskInput } from "./types";
import { ProjectIcon } from "./work-icons";

/*
 * What is known of a task, in one line under its title: its state, who has it, when it is due, who looks
 * at it when it is done and that it is urgent, if it is. The rest is a click away in More. Each fact is
 * the button that changes it. A person who may only read sees the same words, without the ones that ask
 * for something.
 */

interface FactProps {
  task: TaskSummary;
  look: TaskLook;
  canChange: boolean;
  onChange: (input: UpdateTaskInput) => void;
}

export function TaskFacts({
  task,
  project,
  canChange,
  onChange,
  leading,
  className,
}: Omit<FactProps, "look"> & {
  project?: Project;
  /** Before them, such as the task's ID above its raw text. */
  leading?: ReactNode;
  className?: string;
}) {
  const { workspace } = useActiveWorkspace();
  const look = useTaskLook(workspace.id, "none");
  const view = useView();
  const facts: FactProps = { task, look, canChange, onChange };
  return (
    <div data-slot="task-facts" className={cn("flex flex-wrap items-center gap-x-[18px] gap-y-1", className)}>
      {leading}
      <StatusFact {...facts} />
      <WhoFact {...facts} />
      {task.due || canChange ? <DueFact {...facts} /> : null}
      {reviewerOf(task) ? <ReviewerFact {...facts} says /> : null}
      {task.priority === "urgent" ? <PriorityFact {...facts} /> : null}
      {view === "detailed" && task.id ? <span className="text-sm text-muted-foreground tabular-nums">{task.id}</span> : null}
      <More {...facts} project={project} />
    </div>
  );
}

const CHIPS: Partial<Record<TaskStatus, "blue" | "green">> = { in_progress: "blue", done: "green" };

function StatusFact({ task: { status }, canChange, onChange }: FactProps) {
  const words = status ? taskStatusLabels[status] : "No status";
  const fact = (
    <Fact
      chip={(status && CHIPS[status]) || "gray"}
      still={!canChange}
      icon={status ? <TaskStatusIcon status={status} className="size-3.5" /> : undefined}
      iconSize={14}
      aria-label={`Status: ${words}`}
    >
      {words}
    </Fact>
  );
  return canChange ? <StatusMenu value={status} onPick={(status) => onChange({ status })} trigger={fact} /> : fact;
}

/** Whoever a card names too: the agent at work or the one that did it, else the person who has it. The menu is about who has it. */
function WhoFact({ task, look, canChange, onChange }: FactProps) {
  const who = workerOf(task);
  const name = who ? nameTo(look, who) : "No one";
  const whole = whoInFull(task);
  const fact = (
    <Fact
      still={!canChange}
      tone={who ? "default" : "quiet"}
      icon={who ? <TaskFace who={who} look={look} /> : <Nobody />}
      iconSize={20}
      title={whole && whole !== name ? whole : undefined}
      aria-label={`Assignee: ${whole ?? name}`}
    >
      {name}
    </Fact>
  );
  return canChange ? <AssigneeMenu value={assigneeOf(task)} onPick={(assignee) => onChange({ assignee })} trigger={fact} /> : fact;
}

/** A late one says its day too: "Dec 25 · 3 days late". */
function DueFact({ task, look, canChange, onChange }: FactProps) {
  const due = dueOf(task, look.now);
  const words = due ? (due.tone === "late" ? `${formatDay(task.due, look.now)} · ${due.text}` : due.text) : "Add a date";
  const fact = (
    <Fact still={!canChange} tone={due ? (due.tone === "late" ? "late" : "default") : "quiet"} icon={Calendar03Icon} aria-label={due ? `Due ${words}` : undefined}>
      {words}
    </Fact>
  );
  return canChange ? <DateMenu value={task.due} onPick={(day) => onChange({ due: day })} trigger={fact} label="Due date" /> : fact;
}

/** `says` is for the line, where it has no name beside it: "Riley reviews". */
function ReviewerFact({ task, look, canChange, onChange, says = false }: FactProps & { says?: boolean }) {
  const reviewer = reviewerOf(task);
  const name = reviewer ? nameTo(look, reviewer) : "No one";
  const you = name === "You";
  const fact = (
    <Fact
      still={!canChange}
      tone={reviewer ? "default" : "quiet"}
      icon={reviewer ? <TaskFace who={reviewer} look={look} /> : <Nobody />}
      iconSize={20}
      title={says && reviewer && !you ? `${reviewer.name} reviews it` : undefined}
      aria-label={`Reviewer: ${reviewer?.name ?? name}`}
    >
      {says && reviewer ? (you ? "You review" : `${firstName(reviewer.name)} reviews`) : name}
    </Fact>
  );
  return canChange ? <ReviewerMenu value={reviewer} onPick={(reviewer) => onChange({ reviewer })} trigger={fact} /> : fact;
}

function PriorityFact({ task, canChange, onChange }: FactProps) {
  const priority = task.priority ?? "none";
  const words = taskPriorityLabels[priority];
  const fact = (
    <Fact
      still={!canChange}
      tone={priority === "none" ? "quiet" : "default"}
      icon={priority === "none" ? undefined : <TaskPriorityIcon priority={priority} className="size-3.5" />}
      iconSize={14}
      aria-label={`Priority: ${words}`}
    >
      {words}
    </Fact>
  );
  return canChange ? <PriorityMenu value={priority} onPick={(priority) => onChange({ priority })} trigger={fact} /> : fact;
}

function LabelsFact({ task, canChange, onChange }: FactProps) {
  const { labels } = task;
  const fact = (
    <Fact still={!canChange} wrap tone={labels.length > 0 ? "default" : "quiet"} aria-label={labels.length > 0 ? `Labels: ${labels.join(", ")}` : undefined}>
      {labels.length > 0 ? labels.join(", ") : "Add a label"}
    </Fact>
  );
  return canChange ? <LabelsMenu value={labels} teamId={task.teamId} onPick={(labels) => onChange({ labels })} trigger={fact} /> : fact;
}

function More({ project, ...facts }: FactProps & { project?: Project }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Fact tone="quiet" end={ArrowRight01Icon}>
            More
          </Fact>
        }
      />
      <PopoverContent align="start" className="w-[360px] max-w-[calc(100vw-32px)] px-4 py-3.5" aria-label="More about this task">
        <MoreFacts {...facts} project={project} onOpen={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** What is known of a task besides. A row without a value isn't there, but someone who can give it one sees it all the same. */
export function MoreFacts({ project, onOpen, ...facts }: FactProps & { project?: Project; /** Something in it leads away. */ onOpen?: () => void }) {
  const { task, look, canChange } = facts;
  const { workspace } = useActiveWorkspace();
  // The page has asked for them already: those a task has stand under its description.
  const designs = useQuery({ ...taskDesignsQuery(workspace.id, task.id ?? ""), enabled: Boolean(task.id && canChange) });
  const team = task.teamId ? look.teams.get(task.teamId) : undefined;
  const folderPath = project?.path ?? (team ? `/${team.name}` : null);
  return (
    <FactList
      rows={[
        { label: "ID", value: <span className="block py-0.5 tabular-nums">{task.id ?? "No ID yet"}</span> },
        { label: "Priority", value: (canChange || (task.priority ?? "none") !== "none") && <PriorityFact {...facts} /> },
        { label: "Labels", value: (canChange || task.labels.length > 0) && <LabelsFact {...facts} /> },
        { label: "Reviewer", value: (canChange || reviewerOf(task) !== null) && <ReviewerFact {...facts} /> },
        { label: "Designs", value: canChange && designs.data?.length === 0 && <DesignPicker task={task} folderPath={folderPath} onDone={onOpen} trigger={<Fact tone="quiet">Add a design</Fact>} /> },
        { label: "Project", value: project && <ProjectLink project={project} onOpen={onOpen} /> },
        { label: "Agents work in", value: folderPath && <FolderLink path={folderPath} onOpen={onOpen} /> },
        { label: "Started from", value: isSubagentTask(task) && <StartedFrom task={task} onOpen={onOpen} /> },
        { label: "Created by", value: task.createdBy && <CreatedBy task={task} look={look} /> },
      ]}
    />
  );
}

/** A task's project is the folder its file is in, so this opens it. "Move to…" in ··· puts the task in another. */
function ProjectLink({ project, onOpen }: { project: Project; onOpen?: () => void }) {
  return (
    <span className="flex min-w-0" onPointerEnter={showCutText}>
      <OpenLink item={{ kind: "project", project, folder: project.nodeId ? { id: project.nodeId, name: project.name } : null }} onOpen={onOpen} className={factLook()}>
        <IconSlot icon={<ProjectIcon project={project} size="xs" />} size={15} />
        <span {...CUT} className="min-w-0 self-baseline truncate py-0.5">
          {project.name}
        </span>
      </OpenLink>
    </span>
  );
}

/** The folder agents read and write in for a task: its project's, or its team folder. Its tooltip says where it is. */
function FolderLink({ path, onOpen }: { path: string; onOpen?: () => void }) {
  const tree = useTreeState();
  const node = nodeAtPath(tree, path);
  const name = <span className="min-w-0 self-baseline truncate py-0.5">{baseName(path)}</span>;
  return (
    <span className="flex min-w-0" title={folderLabel(path)}>
      {node ? (
        <OpenLink item={{ kind: "node", node }} onOpen={onOpen} className={factLook()}>
          <IconSlot icon={<FolderMark folder={node} state={tree} size="xs" />} size={15} />
          {name}
        </OpenLink>
      ) : (
        name
      )}
    </span>
  );
}

/** From the file's first version, so nobody changes it: "Otterflo for Alex Morgan · Fri 4:20 PM". */
function CreatedBy({ task, look }: Pick<FactProps, "task" | "look">) {
  const by = task.createdBy!;
  const name = by.agent ? createdByName(by) : by.userId === look.reader.me ? "You" : by.name;
  const when = pageTime(task.createdAt, look.now);
  return (
    <span className="flex min-w-0 items-center gap-[7px]" title={task.createdAt ? momentTitle(task.createdAt, look.now) : undefined}>
      {by.agent ? (
        <Face agent={{ harness: by.agent.id, name: agentDisplayName(by.agent) }} size={20} aria-hidden />
      ) : (
        <Face name={by.name} picture={look.pictures.get(by.userId)} size={20} aria-hidden />
      )}
      <span className="min-w-0 self-baseline py-0.5">
        <bdi>{name}</bdi>
        {when ? <span className="text-muted-foreground"> · {when}</span> : null}
      </span>
    </span>
  );
}

/** "Alex Morgan", or "Otterflo for Alex Morgan" when an agent made it for them. */
export function createdByName(by: NonNullable<TaskSummary["createdBy"]>): string {
  return by.agent ? `${agentDisplayName(by.agent)} for ${by.name}` : by.name;
}

const nameTo = (look: TaskLook, who: { type: string; id: string; name: string }) => (who.type === "user" && who.id === look.reader.me ? "You" : who.name);
