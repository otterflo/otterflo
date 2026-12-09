import { BoardColumn, BoardColumnHeader } from "@otterflo/ui/components/task-board";
import { TaskCard } from "@otterflo/ui/components/task-card";
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { TaskList, TaskListGroupHeader, TaskListRow } from "@otterflo/ui/components/task-list";
import { RunList, RunRow } from "@otterflo/ui/components/run-row";
import { ProjectHeader } from "@otterflo/ui/components/project-header";
import {
  PropertyPill,
  TaskAssigneePill,
  TaskDuePill,
  TaskLabelsPill,
  TaskPriorityPill,
  TaskProjectPill,
  TaskStatusPill,
} from "@otterflo/ui/components/property-pill";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { Megaphone01Icon } from "@otterflo/ui/lib/icons";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  taskPriorityLabels,
  taskStatusLabels,
  type TaskAssignee,
  type TaskPriority,
  type TaskStatus,
} from "@otterflo/ui/lib/tasks";
import { BoardBody, Caption, Group } from "./gallery-kit";

const ALEX: TaskAssignee = { type: "user", id: "user-alex", name: "Alex Morgan" };
const ROBIN: TaskAssignee = { type: "user", id: "user-robin", name: "Robin Stone" };
const CLAUDE: TaskAssignee = { type: "agent", id: "agent-claude-code", name: "Claude Code" };
const SPRING = { name: "Spring launch", teamColor: "indigo", teamIcon: Megaphone01Icon };

const STATUS_NOTES: Record<TaskStatus, string> = {
  backlog: "Not planned yet",
  todo: "Ready to start",
  in_progress: "A person or agent is on it",
  in_review: "Waiting for a person",
  done: "Finished and kept",
  canceled: "Won't be done",
};

const PRIORITY_NOTES: Record<TaskPriority, string> = {
  urgent: "Filled ink, always shown",
  high: "Outline ink",
  medium: "Outline gray",
  low: "Smaller, light gray",
  none: "No icon",
};

function IconLegend() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-3">
        {TASK_STATUSES.map((status) => (
          <div key={status} className="flex w-[148px] flex-col gap-2.5">
            <TaskStatusIcon status={status} />
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">{taskStatusLabels[status]}</span>
              <span className="text-xs text-muted-foreground">{STATUS_NOTES[status]}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        {TASK_PRIORITIES.map((priority) => (
          <div key={priority} className="flex w-[148px] flex-col gap-2.5">
            <TaskPriorityIcon priority={priority} />
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">{taskPriorityLabels[priority]}</span>
              <span className="text-xs text-muted-foreground">{PRIORITY_NOTES[priority]}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Cards() {
  return (
    <div className="flex flex-wrap items-start gap-3">
      <div className="flex w-[198px] flex-col gap-2.5">
        <Caption>Default</Caption>
        <TaskCard title="Collect customer quotes" taskId="MKT-21" labels={["research"]} />
      </div>
      <div className="flex w-[198px] flex-col gap-2.5">
        <Caption>Assigned to a person</Caption>
        <TaskCard title="Update the launch FAQ" taskId="MKT-16" due="Dec 6" priority="urgent" assignee={ALEX} />
      </div>
      <div className="flex w-[198px] flex-col gap-2.5">
        <Caption>Agent running</Caption>
        <TaskCard
          title="Draft launch emails"
          taskId="MKT-12"
          due="Dec 4"
          status="in_progress"
          assignee={CLAUDE}
          running={{ agentName: "Claude Code", startedFor: "Alex", elapsed: "4m" }}
        />
      </div>
      <div className="flex w-[198px] flex-col gap-2.5">
        <Caption>In review</Caption>
        <TaskCard
          title="Write pricing page copy"
          taskId="MKT-9"
          due="Dec 3"
          status="in_review"
          assignee={CLAUDE}
          review={{ reviewer: "Alex", changes: "3 files" }}
        />
      </div>
      <div className="flex w-[198px] flex-col gap-2.5">
        <Caption>Done · the title steps back</Caption>
        <TaskCard title="Audience segments sheet" taskId="MKT-10" status="done" assignee={ROBIN} />
      </div>
    </div>
  );
}

function Columns() {
  return (
    <div className="flex flex-wrap items-start gap-6">
      <BoardColumn status="in_progress" count={2} onAdd={() => {}}>
        <TaskCard
          title="Draft launch emails"
          taskId="MKT-12"
          due="Dec 4"
          status="in_progress"
          assignee={CLAUDE}
          running={{ agentName: "Claude Code", startedFor: "Alex", elapsed: "4m" }}
        />
        <TaskCard title="Book the launch webinar" taskId="MKT-15" due="Dec 2" status="in_progress" assignee={ALEX} />
      </BoardColumn>
      <div className="flex w-[216px] flex-col gap-2">
        <BoardColumnHeader standalone status="backlog" count={3} onAdd={() => {}} />
        <BoardColumnHeader standalone status="todo" count={3} onAdd={() => {}} className="[&_[data-slot=task-add-button]]:bg-accent [&_[data-slot=task-add-button]]:text-foreground" />
        <BoardColumnHeader standalone status="in_review" count={1} onAdd={() => {}} />
        <BoardColumnHeader standalone status="done" count={8} onAdd={() => {}} />
        <span className="text-xs text-muted-foreground">Hovered + fills gray · Todo shows it</span>
      </div>
      <BoardColumn status="done" count={8} onAdd={() => {}} footer="6 more this week">
        <TaskCard title="Audience segments sheet" taskId="MKT-10" status="done" assignee={ROBIN} />
      </BoardColumn>
    </div>
  );
}

function ListRows() {
  return (
    <TaskList className="w-full min-w-[720px]">
      <TaskListGroupHeader status="in_progress" count={2} onAdd={() => {}} />
      <TaskListRow
        status="in_progress"
        taskId="MKT-12"
        title="Draft launch emails"
        running={{ agentName: "Claude Code", startedFor: "Alex" }}
        project={SPRING}
        due="Dec 4"
        assignee={CLAUDE}
      />
      <TaskListRow
        status="in_progress"
        taskId="MKT-15"
        title="Book the launch webinar"
        labels={["events"]}
        project={SPRING}
        due="Dec 2"
        assignee={ALEX}
        className="bg-accent"
      />
      <TaskListGroupHeader status="todo" count={3} onAdd={() => {}} />
      <TaskListRow
        status="todo"
        taskId="MKT-16"
        title="Update the launch FAQ"
        project={SPRING}
        priority="urgent"
        due="Nov 20"
        overdue
        assignee={ALEX}
      />
      <TaskListRow status="todo" taskId="MKT-17" title="Pick the launch day images" />
    </TaskList>
  );
}

function Pills() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <TaskStatusPill status="in_progress" />
        <TaskPriorityPill priority="high" />
        <TaskAssigneePill assignee={CLAUDE} />
        <TaskAssigneePill assignee={ALEX} />
        <TaskLabelsPill labels={["email", "launch"]} />
        <TaskDuePill due="Dec 4" />
        <TaskProjectPill name="Spring launch" teamColor="indigo" teamIcon={Megaphone01Icon} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <TaskDuePill due="Nov 20" overdue late="1 day late" />
        <TaskLabelsPill labels={[]} />
        <TaskDuePill due={null} />
        <TaskPriorityPill priority="none" />
        <TaskAssigneePill assignee={null} />
        <span className="pl-2 text-xs text-muted-foreground">Overdue · empty pills name the property in gray</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Caption className="w-24">Small · 24</Caption>
        <TaskStatusPill size="sm" status="todo" />
        <TaskProjectPill size="sm" name="Spring launch" teamColor="indigo" teamIcon={Megaphone01Icon} />
        <TaskAssigneePill size="sm" assignee={null} />
        <TaskPriorityPill size="sm" priority="none" />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Caption className="w-24">Hover, focus</Caption>
        <TaskStatusPill status="todo" aria-expanded />
        <PropertyPill data-preview="focus" icon={<TaskPriorityIcon priority="urgent" className="size-3.5" />}>
          Urgent
        </PropertyPill>
      </div>
    </div>
  );
}

function Runs() {
  return (
    <RunList className="w-full min-w-[620px]">
      <RunRow agentName="Claude Code" startedFor="Alex" status="running" activity="Writing the reminder email" meta="4 min" />
      <RunRow agentName="Claude Code" startedFor="Alex" status="waiting_approval" activity="Asks to send a test email" meta="Paused" />
      <RunRow agentName="Claude Code" startedFor="Alex" status="finished" activity="Finished · 3 files changed" meta="6 min · $0.74" />
      <RunRow agentName="Codex" startedFor="Sam" status="stopped" activity="Stopped by Sam · nothing kept" meta="2 min · $0.12" />
      <RunRow agentName="Codex" startedFor="Dana" status="queued" activity="Waiting to start" meta="Queued" />
      <RunRow agentName="Claude Code" startedFor="Robin" status="failed" activity="Couldn't reach the runner" meta="1 min" />
    </RunList>
  );
}

function Project() {
  return (
    <ProjectHeader
      className="w-full max-w-[760px]"
      team={{ name: "Marketing", color: "indigo", icon: Megaphone01Icon }}
      title="Spring launch"
      description="Ship the spring release: emails, webinar, pricing page and FAQ."
      lead={{ name: "Alex Morgan" }}
      targetDate="Dec 12"
      folder="Marketing / Spring launch"
      progress={{ done: 8, inProgress: 3, total: 14 }}
    >
      <Tabs defaultValue="files">
        <TabsList variant="line">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="tasks">
            Tasks <span className="text-xs font-normal text-muted-foreground">14</span>
          </TabsTrigger>
          <TabsTrigger value="files">
            Files <span className="text-xs font-normal text-muted-foreground">9</span>
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </ProjectHeader>
  );
}

export function TasksBoard() {
  return (
    <BoardBody>
      <Group
        title="Status and priority"
        note="Rounded squares that fill up: gray before work starts, blue while it moves, green when done. A flag: ink for urgent and high, gray for medium, a smaller light flag for low."
      >
        <IconLegend />
      </Group>
      <Group title="Task cards" note="Radius 12, a 10% ink line, no shadow. A running agent adds a strip with the halftone sea; a task waiting for review adds one with who reviews.">
        <Cards />
      </Group>
      <Group title="Board column" note="A gray lane with a 1px line, radius 12, 6 inside. The header carries status, name, count and + to add a task in that status.">
        <Columns />
      </Group>
      <Group title="List rows" note="34 high, hairlines between, grouped under 32 headers. Fixed lanes: status, ID, title, then project, urgent flag, date and assignee on the right.">
        <ListRows />
      </Group>
      <Group title="Property pills" note="28 high, radius 8, gray with a 1px line, 14 icons. Each opens its menu. Overdue turns the date yellow with a warning triangle.">
        <Pills />
      </Group>
      <Group title="Run rows" note="One agent on one task, named with whose access it works. Queued and failed are not on the board yet.">
        <Runs />
      </Group>
      <Group title="Project header" note="A project is a folder in its team folder. Title 20, one line of purpose, the lead and target as pills. Progress splits done (green) from in progress (blue).">
        <Project />
      </Group>
    </BoardBody>
  );
}
