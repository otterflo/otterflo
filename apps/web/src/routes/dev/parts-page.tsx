import * as React from "react";
import { Card } from "@otterflo/ui/components/card";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import { OtterFace } from "@otterflo/ui/components/otter-face";
import { Crumbs, HeaderButton, PageHeader } from "@otterflo/ui/components/page-header";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { PanelHeading, PanelNew, PanelRow, RowButton } from "@otterflo/ui/components/panel-row";
import { Pointable } from "@otterflo/ui/components/pointed";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { TeamBox, TeamBoxHead, TeamBoxRow } from "@otterflo/ui/components/team-box";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowUp02Icon,
  Calendar03Icon,
  Cancel01Icon,
  CheckListIcon,
  FlashIcon,
  HugeiconsIcon,
  KanbanIcon,
  LeftToRightListBulletIcon,
  Mic01Icon,
  PlusSignIcon,
  Search01Icon,
  UserCheck01Icon,
  UserMultipleIcon,
} from "@otterflo/ui/lib/icons";
import { moveRowFocus } from "@otterflo/ui/lib/row-focus";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { teamOf } from "./parts-story";

/*
 * One whole page put together from the shared parts: the side panel, a chat and the tasks it is about.
 * Click a card to point at it. The message box and the messages are drawn here; the chat has its own.
 */

interface Task {
  title: string;
  status: TaskStatus;
  /** Without one, an agent does it. */
  who?: string;
  due: string;
  icon: ColorIconName;
  working?: boolean;
  tag?: { tone: TagTone; text: string };
  picture?: React.ReactNode;
}

/** Two small drawings, where the app shows a design's own preview. A design keeps its colors in dark. */
const POST = (
  <svg viewBox="0 0 72 72" className="light size-[72px] rounded-[5px]" aria-hidden>
    <rect width="72" height="72" className="fill-agent" />
    <path d="M8 12h30M8 20h18M8 60h12" className="stroke-primary-foreground/80" strokeWidth="4" strokeLinecap="round" />
    <circle cx="50" cy="48" r="13" fill="none" className="stroke-primary-foreground/40" strokeWidth="6" />
    <path d="M50 35a13 13 0 0 1 9 4" fill="none" className="stroke-primary-foreground" strokeWidth="6" />
  </svg>
);
const SCREENS = (
  <svg viewBox="0 0 168 72" className="h-[72px] w-[168px]" aria-hidden>
    {[0, 44].map((x) => (
      <g key={x} className="light" transform={`translate(${x} 0)`}>
        <rect width="36" height="72" rx="5" className="fill-agent-tint" />
        <rect x="5" y="22" width="26" height="30" rx="4" className="fill-background" />
        <rect x="9" y="42" width="18" height="5" rx="2" className="fill-agent" />
      </g>
    ))}
    {[88, 132].map((x) => (
      <rect key={x} x={x + 0.5} y="0.5" width="35" height="71" rx="4.5" fill="none" className="stroke-border-focus" strokeDasharray="3 3" />
    ))}
  </svg>
);

const TASKS: readonly Task[] = [
  { title: "Call Tidewell about invites", status: "todo", who: "Avery Cole", due: "Today", icon: "boat" },
  { title: "Renewal quote for Kestrel", status: "todo", who: "Jordan Hayes", due: "Wed, Dec 30", icon: "target" },
  { title: "Post about the faster list", status: "todo", who: "Quinn Foster", due: "Thu, Dec 31", icon: "marketing", picture: POST },
  { title: "Invite emails bounce", status: "in_progress", due: "Today", icon: "rocket", working: true },
  { title: "Dates show in UTC", status: "in_progress", due: "Today", icon: "rocket", working: true },
  { title: "Invite screen", status: "in_progress", who: "Sam Taylor", due: "Tue, Dec 29", icon: "rocket", picture: SCREENS },
  { title: "January onboarding calls", status: "in_progress", who: "Avery Cole", due: "Thu, Dec 31", icon: "boat" },
  { title: "Exports email", status: "in_review", due: "Today", icon: "boat", tag: { tone: "amber", text: "Waiting for you" } },
  { title: "Remove the old export", status: "in_review", due: "Today", icon: "rocket", tag: { tone: "amber", text: "Waiting for you" } },
  { title: "Slow customer list", status: "in_review", due: "Today", icon: "rocket", tag: { tone: "gray", text: "Drew reviews" } },
  { title: "Help article: exports", status: "in_review", due: "Tue, Dec 29", icon: "boat", tag: { tone: "gray", text: "Riley reviews" } },
];

const LANES: readonly { status: TaskStatus; label: string }[] = [
  { status: "todo", label: "To do" },
  { status: "in_progress", label: "In progress" },
  { status: "in_review", label: "In review" },
];

const LISTS = [
  { label: "My tasks", icon: UserCheck01Icon, count: 5 },
  { label: "Due this week", icon: Calendar03Icon, count: 11 },
  { label: "All tasks", icon: CheckListIcon, count: 23 },
  { label: "Projects", icon: KanbanIcon, count: 3 },
] as const;

function TaskCard({ task, pointed, onPoint }: { task: Task; pointed: boolean; onPoint: () => void }) {
  const who = task.who ?? "Otterflo";
  return (
    <Pointable pointed={pointed} label={task.title} onPoint={onPoint} className="rounded-xl">
      <Card className="gap-2 px-3 pt-3 pb-[11px]" onPointerEnter={showCutText}>
        <div className="flex min-h-5 items-center gap-2">
          <span {...CUT} className="min-w-0 flex-1 truncate font-medium">
            {task.title}
          </span>
          {task.working ? <WorkingDots /> : null}
        </div>
        {task.tag ? (
          <div className="flex min-w-0">
            <Tag tone={task.tag.tone}>{task.tag.text}</Tag>
          </div>
        ) : null}
        {task.picture ? <div className="flex h-[88px] items-center justify-center overflow-hidden rounded-md bg-canvas">{task.picture}</div> : null}
        <div className="flex min-h-5 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
          {task.who ? <Face name={task.who} size={20} aria-hidden /> : <OtterFace size={20} />}
          <span>{who.split(" ")[0]}</span>
          <span aria-hidden>·</span>
          <span className={cn("min-w-0 flex-1 truncate", task.due === "Today" && "text-foreground")}>{task.due}</span>
          <ColorIcon name={task.icon} size={14} />
        </div>
      </Card>
    </Pointable>
  );
}

/** The same tasks as rows. */
function TaskRow({ task, pointed, onPoint }: { task: Task; pointed: boolean; onPoint: () => void }) {
  return (
    <Pointable pointed={pointed} label={task.title} onPoint={onPoint} className="flex min-h-10 items-center gap-2.5 rounded-md px-2 text-sm" onPointerEnter={showCutText}>
      <TaskStatusIcon status={task.status} className="size-3.5" />
      <span {...CUT} className="min-w-0 flex-1 truncate">
        {task.title}
      </span>
      {task.working ? <WorkingDots /> : null}
      {task.tag ? <Tag tone={task.tag.tone}>{task.tag.text}</Tag> : null}
      {task.who ? <Face name={task.who} size={20} /> : <OtterFace size={20} label="Otterflo" />}
      <span className={cn("w-[84px] text-[12px] leading-4 text-muted-foreground", task.due === "Today" && "text-foreground")}>{task.due}</span>
      <ColorIcon name={task.icon} size={14} />
    </Pointable>
  );
}

function SidePanel({ list, onList }: { list: string; onList: (list: string) => void }) {
  const [open, setOpen] = React.useState<readonly string[]>(["Customer Success", "Development"]);
  const box = (name: string) => ({
    open: open.includes(name),
    onToggle: () => setOpen((now) => (now.includes(name) ? now.filter((each) => each !== name) : [...now, name])),
  });
  return (
    <div className="@container/panel flex w-[270px] shrink-0 flex-col border-r border-border bg-sidebar">
      <div className="flex min-h-12 items-center gap-2 px-3.5 text-sm font-medium">
        <span className="flex-1">Tasks</span>
        <RowButton label="Search tasks" icon={Search01Icon} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2" onKeyDown={moveRowFocus}>
        <PanelNew>New task</PanelNew>
        <div className="h-3.5 shrink-0" />
        {LISTS.map((each) => (
          <PanelRow key={each.label} icon={each.icon} label={each.label} count={each.count} selected={each.label === list} onClick={() => onList(each.label)} />
        ))}
        <PanelHeading>Team Folders</PanelHeading>
        <div className="flex flex-col gap-1">
          <TeamBox vars={teamOf("General").vars}>
            <TeamBoxHead icon={teamOf("General").icon} name="General" {...box("General")} />
          </TeamBox>
          <TeamBox vars={teamOf("Sales").vars}>
            <TeamBoxHead icon={teamOf("Sales").icon} name="Sales" count={4} {...box("Sales")} />
          </TeamBox>
          <TeamBox vars={teamOf("Customer Success").vars}>
            <TeamBoxHead icon={teamOf("Customer Success").icon} name="Customer Success" count={6} {...box("Customer Success")} />
            {box("Customer Success").open ? (
              <>
                <TeamBoxRow icon={<ColorIcon name="people" />} label="Onboarding" count={3} selected={list === "Onboarding"} onClick={() => onList("Onboarding")} />
                <TeamBoxRow icon={<ColorIcon name="support" />} label="Help articles" count={3} selected={list === "Help articles"} onClick={() => onList("Help articles")} />
              </>
            ) : null}
          </TeamBox>
          <TeamBox vars={teamOf("Development").vars}>
            <TeamBoxHead icon={teamOf("Development").icon} name="Development" count={9} {...box("Development")} />
            {box("Development").open ? (
              <>
                <TeamBoxRow icon={<ColorIcon name="flag" />} label="January release" count={7} selected={list === "January release"} onClick={() => onList("January release")} />
                <TeamBoxRow icon={<ColorIcon name="tasks" />} label="Bugs" count={2} selected={list === "Bugs"} onClick={() => onList("Bugs")} />
              </>
            ) : null}
          </TeamBox>
          <TeamBox vars={teamOf("Marketing").vars}>
            <TeamBoxHead icon={teamOf("Marketing").icon} name="Marketing" count={4} {...box("Marketing")} />
          </TeamBox>
        </div>
      </div>
    </div>
  );
}

/** What a person wrote, what the agent did and what it said: drawn here, so the column reads as one. */
const Asked = ({ children }: { children: React.ReactNode }) => (
  <p className="max-w-full self-end rounded-[14px] bg-subtle px-3.5 py-[9px] text-[15px] leading-6">{children}</p>
);
const Worked = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
    {children}
    <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} className="size-3.5" />
  </p>
);
const Answer = ({ children }: { children: React.ReactNode }) => <p className="text-[15px] leading-6">{children}</p>;

/** A picture of the chat's message box: it takes no typing. */
function MessageBox({ about }: { about: string | null }) {
  return (
    <div aria-hidden className="mx-4 mb-4 flex h-36 shrink-0 flex-col justify-between rounded-[16px] border border-input bg-card p-2.5">
      <div className="flex flex-col gap-3">
        {about ? (
          <div className="flex min-w-0 items-center gap-2 px-1.5 text-[12px] leading-4 text-muted-foreground">
            About
            <span className="flex h-[26px] min-w-0 items-center gap-1.5 rounded-sm bg-chip px-2 font-medium text-foreground">
              <ColorIcon name="tasks" size={14} />
              <span className="truncate">{about}</span>
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3 text-muted-foreground" />
            </span>
          </div>
        ) : null}
        <span className="flex items-center gap-px px-1.5 text-[15px] leading-[22px]">
          Jordan is out until Wednesday. I’ll take it.
          <span className="h-[18px] w-0.5 bg-primary" />
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-full bg-chip">
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={1.5} className="size-4" />
        </span>
        <ColorIcon name="folder" size={20} />
        <HugeiconsIcon icon={FlashIcon} strokeWidth={1.5} className="size-4 text-muted-foreground" />
        <span className="flex-1" />
        <span className="font-medium">Sonnet 5.6</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} className="size-3 text-muted-foreground" />
        <span className="text-muted-foreground">High</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} className="size-3 text-muted-foreground" />
        <HugeiconsIcon icon={Mic01Icon} strokeWidth={1.5} className="size-4" />
        <span className="flex size-8 items-center justify-center rounded-full bg-send text-send-foreground">
          <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} className="size-4" />
        </span>
      </div>
    </div>
  );
}

function Chat({ about, onPoint }: { about: string | null; onPoint: (title: string) => void }) {
  return (
    <div className="@container/page flex w-[400px] shrink-0 flex-col border-r border-border">
      <PageHeader actions={<HeaderButton label="New chat" icon={PlusSignIcon} />} onClose={() => {}} closeLabel="Close the chat">
        <Crumbs items={[{ icon: <ColorIcon name="chats" />, label: "Due this week" }]} />
      </PageHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        <Asked>What’s due this week?</Asked>
        <Worked>Worked for 6 seconds</Worked>
        <Answer>11 tasks. Two wait for you, and nobody had the help article on exports.</Answer>
        <Asked>You write it, like the one on imports.</Asked>
        <Worked>Worked for 2 minutes</Worked>
        <Answer>It’s written. Riley reads it next, since Riley gets those questions.</Answer>
        <ThingCard
          icon={<ColorIcon name="tasks" />}
          title="Help article: exports"
          tags={<Tag tone="gray">In review</Tag>}
          pointed={about === "Help article: exports"}
          onClick={() => onPoint("Help article: exports")}
        />
      </div>
      <MessageBox about={about} />
    </div>
  );
}

export function TasksPage() {
  const [list, setList] = React.useState("Due this week");
  const [view, setView] = React.useState<"board" | "list">("board");
  const [who, setWho] = React.useState("Everyone");
  const [pointed, setPointed] = React.useState<string | null>("Renewal quote for Kestrel");
  const point = (title: string) => setPointed((now) => (now === title ? null : title));
  const shown = TASKS.filter((task) => who === "Everyone" || (task.who ?? "Otterflo") === who);
  return (
    <div data-part="page" className="flex h-[900px] min-w-[1060px] overflow-hidden rounded-lg border border-border bg-background">
      <SidePanel list={list} onList={setList} />
      <Chat about={pointed} onPoint={point} />
      <div className="@container/page flex min-w-0 flex-1 flex-col">
        <PageHeader
          actions={
            <>
              <Segmented
                label="View"
                value={view}
                onChange={setView}
                items={[
                  { value: "board", label: "Board", icon: KanbanIcon },
                  { value: "list", label: "List", icon: LeftToRightListBulletIcon },
                ]}
              />
              <DropdownMenu>
                <DropdownMenuTrigger render={<HeaderButton label="More" />} />
                <DropdownMenuContent align="end">
                  <DropdownMenuItem>Copy link</DropdownMenuItem>
                  <DropdownMenuItem>Show finished tasks</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
          onClose={() => {}}
          closeLabel="Close the page"
        >
          <Crumbs items={[{ icon: <ColorIcon name="tasks" />, label: "Tasks" }]} />
        </PageHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto px-6 pt-5 pb-6">
          <PageTitle
            count="11 of 23 tasks"
            actions={
              <DropdownMenu>
                <DropdownMenuTrigger render={<ChoiceButton icon={UserMultipleIcon}>{who}</ChoiceButton>} />
                <DropdownMenuContent align="end">
                  <DropdownMenuRadioGroup value={who} onValueChange={(value) => setWho(String(value))}>
                    {["Everyone", "Avery Cole", "Jordan Hayes", "Sam Taylor", "Quinn Foster", "Otterflo"].map((name) => (
                      <DropdownMenuRadioItem key={name} value={name}>
                        {name}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            }
          >
            {list}
          </PageTitle>
          {view === "list" ? (
            <div className="-mx-2 flex flex-col">
              {shown.map((task) => (
                <TaskRow key={task.title} task={task} pointed={pointed === task.title} onPoint={() => point(task.title)} />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-3 items-start gap-3.5">
              {LANES.map(({ status, label }) => {
                const tasks = shown.filter((task) => task.status === status);
                return (
                  <section key={status} aria-label={label} className="flex min-w-0 flex-col gap-2.5">
                    <h3 className="flex h-6 items-center gap-2 px-0.5 text-sm font-medium">
                      <TaskStatusIcon status={status} className="size-3.5" />
                      {label}
                      <span className="font-normal text-muted-foreground">{tasks.length}</span>
                    </h3>
                    {tasks.map((task) => (
                      <TaskCard key={task.title} task={task} pointed={pointed === task.title} onPoint={() => point(task.title)} />
                    ))}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
