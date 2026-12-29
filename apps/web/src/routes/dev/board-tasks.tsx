import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Face } from "@otterflo/ui/components/face";
import { FoldRow } from "@otterflo/ui/components/fold-row";
import { ListRow } from "@otterflo/ui/components/list-row";
import { Board, BoardColumn } from "@otterflo/ui/components/task-board";
import { Tag } from "@otterflo/ui/components/tag";
import { TaskCard } from "@otterflo/ui/components/task-card";
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { TaskGroup } from "@otterflo/ui/components/task-list";
import { RunList, RunRow } from "@otterflo/ui/components/run-row";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  taskPriorityLabels,
  taskStatusLabels,
  type TaskAssignee,
  type TaskPriority,
  type TaskStatus,
} from "@otterflo/ui/lib/tasks";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { BoardBody, Caption, Group } from "./gallery-kit";

const ALEX: TaskAssignee = { type: "user", id: "user-alex", name: "Alex Morgan" };
const ROBIN: TaskAssignee = { type: "user", id: "user-robin", name: "Robin Stone" };
const CLAUDE: TaskAssignee = { type: "agent", id: "agent-claude-code", name: "Claude Code" };
const SPRING = { name: "Spring launch", icon: <ColorIcon name="project" size={14} /> };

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

const person = (name: string) => ({ face: <Face name={name} size={20} aria-hidden />, name: name.split(" ")[0]! });
const OTTERFLO = { face: <Face agent={{ harness: "otterflo", name: "Otterflo" }} size={20} aria-hidden />, name: "Otterflo" };
const folder = (icon: string, color: "indigo" | "orange") => <TeamFolderSquare team={{ icon, color }} size={14} />;
const MARKETING = folder("megaphone", "indigo");
const PRODUCT = folder("package", "orange");
/** Where a design's small pictures stand. */
const PICTURE = <span aria-hidden className="block h-[88px] rounded-md bg-canvas" />;

function Cards() {
  return (
    <div className="flex flex-wrap items-start gap-3.5">
      {(
        [
          ["Assigned to a person", <TaskCard title="Collect customer quotes" who={person("Riley Moore")} due={{ text: "Today", tone: "today" }} place={MARKETING} />],
          ["An agent is working", <TaskCard title="Draft launch emails" working who={OTTERFLO} due={{ text: "Wed, Dec 30", tone: "plain" }} place={MARKETING} />],
          ["It waits for you", <TaskCard title="Write pricing page copy" tag={{ tone: "amber", text: "Waiting for you" }} who={OTTERFLO} due={{ text: "Today", tone: "today" }} place={PRODUCT} />],
          ["Late, urgent, nobody has it", <TaskCard title="Fix the broken link in the footer" urgent who={null} due={{ text: "3 days late", tone: "late" }} place={PRODUCT} />],
          ["With what it looks like", <TaskCard title="Billing cards, second round" picture={PICTURE} who={person("Drew Ellis")} due={{ text: "Jan 22", tone: "plain" }} place={PRODUCT} />],
          ["Asked about", <TaskCard title="Update the launch FAQ" pointed who={person("Sam Taylor")} />],
          ["Picked", <TaskCard title="Pick the launch day images" selected who={person("Dana Brooks")} />],
          ["Done", <TaskCard title="Audience segments sheet" done who={person("Casey Reed")} due={{ text: "Dec 21", tone: "plain" }} place={MARKETING} />],
        ] as const
      ).map(([caption, card]) => (
        <div key={caption} className="flex w-[208px] flex-col gap-2.5">
          <Caption>{caption}</Caption>
          {card}
        </div>
      ))}
    </div>
  );
}

function Columns() {
  return (
    <div className="flex h-[360px] w-full max-w-[700px] flex-col">
      <Board>
        <BoardColumn status="todo" count={2} onAdd={() => {}}>
          <TaskCard title="Collect customer quotes" who={person("Riley Moore")} due={{ text: "Today", tone: "today" }} place={MARKETING} />
          <TaskCard title="Pick the launch day images" who={null} place={MARKETING} />
          <FoldRow label="Backlog" count={6} open={false} onToggle={() => {}} />
        </BoardColumn>
        <BoardColumn status="in_progress" count={2} lit onAdd={() => {}}>
          <TaskCard title="Draft launch emails" working who={OTTERFLO} due={{ text: "Wed, Dec 30", tone: "plain" }} place={MARKETING} />
          <TaskCard title="Book the launch webinar" who={person("Alex Morgan")} place={MARKETING} />
        </BoardColumn>
        <BoardColumn status="in_review" count={1} onAdd={() => {}}>
          <TaskCard title="Write pricing page copy" tag={{ tone: "amber", text: "Waiting for you" }} who={OTTERFLO} due={{ text: "Today", tone: "today" }} place={PRODUCT} />
          <FoldRow label="Done" count={14} open={false} onToggle={() => {}} />
        </BoardColumn>
      </Board>
    </div>
  );
}

function ListRows() {
  const face = (name: string) => <Face name={name} size={28} aria-hidden />;
  const mark = (status: TaskStatus) => <TaskStatusIcon status={status} label className="size-3.5" />;
  return (
    <div className="@container/page w-full min-w-[720px]">
      <TaskGroup status="in_progress" count={2} onAdd={() => {}} onToggle={() => {}}>
        <ListRow title="Draft launch emails" working="Otterflo is working on this" icon={mark("in_progress")} note={["Otterflo for Alex Morgan", "MKT-12"]} place={{ icon: MARKETING, name: "Marketing" }} time="Wed, Dec 30" />
        <ListRow title="Book the launch webinar" picture={face("Alex Morgan")} icon={mark("in_progress")} note={["Alex Morgan", "MKT-15", "events"]} place={{ icon: MARKETING, name: "Marketing" }} time="Today" />
      </TaskGroup>
      <TaskGroup status="in_review" count={1} onAdd={() => {}} onToggle={() => {}}>
        <ListRow
          title="Write pricing page copy"
          picture={<Face agent={{ harness: "otterflo", name: "Otterflo" }} size={28} aria-hidden />}
          icon={mark("in_review")}
          note={["Otterflo", "PRO-9", "3 files"]}
          tags={<Tag tone="amber">Waiting for you</Tag>}
          place={{ icon: PRODUCT, name: "Product" }}
          time="Today"
        />
      </TaskGroup>
      <TaskGroup status="done" count={14} open={false} onAdd={() => {}} onToggle={() => {}} />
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

export function TasksBoard() {
  return (
    <BoardBody>
      <Group
        title="Status and priority"
        note="Circles that fill up: open before work starts, half full in blue while it moves, three quarters full in violet while someone looks at it, a green check when done. A flag: ink for urgent and high, gray for medium, a smaller light flag for low."
      >
        <IconLegend />
      </Group>
      <Group title="Task cards" note="A title, at most one tag, and one line: who has it, when it is due, and the icon of its team folder. The dots move while an agent works. Everything else is in the tooltip and on the task’s page.">
        <Cards />
      </Group>
      <Group title="Board" note="Columns 208 to 320 wide without a ground of their own, 14 apart. The heading has the status, how many, and + while the pointer is in the column. Backlog and Done are a quiet line at the foot of a column until they are opened. The blue one takes the card that is held over it.">
        <Columns />
      </Group>
      <Group title="List rows" note="54 high, under headings of 32 that stay in view. The second line says more than a card: the whole name, the ID, priority and labels, and how many files an agent changed.">
        <ListRows />
      </Group>
      <Group title="Run rows" note="One agent on one task, named with whose access it works. Queued and failed are not on the board yet.">
        <Runs />
      </Group>
    </BoardBody>
  );
}
