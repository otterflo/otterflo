import * as React from "react";
import { AskHere } from "@otterflo/ui/components/ask-here";
import { Badge } from "@otterflo/ui/components/badge";
import { Button } from "@otterflo/ui/components/button";
import { ChangedBar } from "@otterflo/ui/components/changed-bar";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DayLine } from "@otterflo/ui/components/day-line";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Face } from "@otterflo/ui/components/face";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { OtterFace } from "@otterflo/ui/components/otter-face";
import { Crumbs, HeaderButton, HeaderTime, PageHeader } from "@otterflo/ui/components/page-header";
import { DetailLine, PageTitle, SectionTitle } from "@otterflo/ui/components/page-title";
import { PanelHeading, PanelNew, PanelRow, RowButton } from "@otterflo/ui/components/panel-row";
import { Pointable, pointedRing } from "@otterflo/ui/components/pointed";
import { QuestionChip } from "@otterflo/ui/components/question-chip";
import { RadioCard, RadioGroup } from "@otterflo/ui/components/radio-group";
import { Segmented } from "@otterflo/ui/components/segmented";
import { SoftPanel } from "@otterflo/ui/components/soft-panel";
import { Switch } from "@otterflo/ui/components/switch";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import { TeamBox, TeamBoxHead, TeamBoxRow } from "@otterflo/ui/components/team-box";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import {
  Calendar03Icon,
  CheckListIcon,
  Clock01Icon,
  FlashIcon,
  HistoryIcon,
  HugeiconsIcon,
  KanbanIcon,
  LeftToRightListBulletIcon,
  Mic01Icon,
  PlayIcon,
  PlusSignIcon,
  Settings02Icon,
  UserCheck01Icon,
  SquareLock02Icon,
  UserMultipleIcon,
} from "@otterflo/ui/lib/icons";
import { moveRowFocus } from "@otterflo/ui/lib/row-focus";
import { cn } from "@otterflo/ui/lib/utils";
import { changeTags, ChangeTags } from "@/features/changes/change-tags";
import { dayGroups, dayTitle, dueDay, pageTime, rowTime, runTime, sinceTitle, withZone } from "@/lib/time";
import { BoardBody, Caption, Group, Specimen } from "./gallery-kit";
import { PersonMenus } from "./parts-people";
import { at, NOW, Place, teamOf } from "./parts-story";

/* ---------- Side panel ---------- */

/** A side panel of one width. The container is the element with the panel's whole width, and the padding is inside it. */
export function Panel({ width = 270, children, className }: { width?: number; children: React.ReactNode; className?: string }) {
  return (
    <div className="w-fit max-w-full shrink-0 rounded-lg border border-border bg-sidebar" data-panel={width}>
      <div className="@container/panel max-w-full" style={{ width }}>
        <div className={cn("flex flex-col p-2", className)} onKeyDown={moveRowFocus}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** What a row can do besides leading somewhere, as a menu at its end. */
export function RowMenu({ name }: { name: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<RowButton label={`More for ${name}`} />} />
      <DropdownMenuContent>
        <DropdownMenuItem>Open in a new tab</DropdownMenuItem>
        <DropdownMenuItem>Rename</DropdownMenuItem>
        <DropdownMenuItem>Copy link</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const WAITING = changeTags({ waiting: true });
const LINES = changeTags({ changes: { added: 64, removed: 21, files: 5 } });

/** When the weekly digest runs, in the zone it was planned in: "Mondays, 8:38 AM Eastern", wherever you are. */
const DIGEST = withZone("2026-12-28T13:38:00Z", NOW, "America/New_York");

function Rows() {
  const [picked, setPicked] = React.useState("Due this week");
  const [on, setOn] = React.useState(true);
  const [open, setOpen] = React.useState<readonly string[]>(["Private"]);
  const folds = (name: string) => ({
    open: open.includes(name),
    onToggle: () => setOpen((now) => (now.includes(name) ? now.filter((each) => each !== name) : [...now, name])),
  });
  const row = (label: string) => ({ label, selected: picked === label, onClick: () => setPicked(label) });
  return (
    <Panel>
      <PanelNew>New task</PanelNew>
      <PanelRow icon={UserCheck01Icon} count={5} menu={<RowMenu name="My tasks" />} {...row("My tasks")} />
      <PanelRow icon={Calendar03Icon} count={11} {...row("Due this week")} />
      <PanelRow icon={CheckListIcon} count="6 open" {...row("Everything the team still has to do")} />
      <PanelHeading note="Last run">On</PanelHeading>
      <PanelRow icon={<ColorIcon name="routines" />} note="Mondays, 8:38 AM" count="8:41 AM" {...row("Weekly bug digest")} />
      <PanelRow
        icon={FlashIcon}
        note="When a payment fails"
        end={<Switch size="sm" checked={on} onCheckedChange={setOn} aria-label="Failed payments" />}
        {...row("Failed payments")}
      />
      <PanelHeading
        {...folds("Private")}
        action={<RowButton label="New folder" icon={PlusSignIcon} />}
        menu={<RowButton label="Sort folders" />}
      >
        Private
      </PanelHeading>
      {folds("Private").open ? (
        <>
          <PanelRow icon={<ColorIcon name="fromchats" />} label="From chats" render={<Place />} {...folds("From chats")} />
          {/* 28 in, under the icon of a row with a chevron. */}
          <PanelRow className="pl-7" icon={<ColorIcon name="private" />} end={<HugeiconsIcon icon={SquareLock02Icon} strokeWidth={1.75} className="size-3.5 text-muted-foreground" />} {...row("Notes")} />
          <PanelRow className="pl-7" icon={<ColorIcon name="doc" />} label="january-plan.md" render={<Place />} menu={<RowMenu name="january-plan.md" />} />
        </>
      ) : null}
      <PanelHeading {...folds("Shared with you")} action={<Place>See all</Place>}>
        Shared with you
      </PanelHeading>
    </Panel>
  );
}

interface RowState {
  state: string;
  preview?: "hover" | "pressed";
  selected?: boolean;
  dropTarget?: boolean;
  disabled?: boolean;
  renaming?: boolean;
}

const STATES: readonly RowState[] = [
  { state: "At rest" },
  { state: "Pointer or keyboard on it", preview: "hover" },
  { state: "Pressed", preview: "pressed" },
  { state: "Selected", selected: true },
  { state: "Selected, keyboard on it", selected: true, preview: "hover" },
  { state: "Something dragged over it", dropTarget: true },
  { state: "Off", disabled: true },
  { state: "Being renamed", renaming: true },
];

/** The field a row's `field` takes while it is renamed: the app's own, as tall as the name. */
const NameField = ({ value }: { value: string }) => (
  <input
    aria-label="Name"
    defaultValue={value}
    className="-ml-[5px] min-w-0 flex-1 rounded-[4px] border border-border-focus bg-field px-1 text-sm leading-[18px] outline-none"
  />
);

function RowStates({ kind }: { kind: "panel" | "team" }) {
  const rows = STATES.map(({ state, preview, selected, dropTarget, disabled, renaming }) => {
    const props = {
      label: state,
      count: 3,
      "data-preview": preview,
      selected,
      dropTarget,
      disabled,
      render: <Place />,
      menu: disabled || renaming ? undefined : <RowMenu name={state} />,
      field: renaming ? <NameField value={state} /> : undefined,
    };
    return kind === "panel" ? <PanelRow key={state} icon={CheckListIcon} {...props} /> : <TeamBoxRow key={state} icon={<ColorIcon name="support" />} {...props} />;
  });
  return kind === "panel" ? (
    <Panel className="gap-1">{rows}</Panel>
  ) : (
    <Panel>
      <TeamBox vars={teamOf("Customer Success").vars} className="gap-1">
        {rows}
      </TeamBox>
    </Panel>
  );
}

/** A team folder's files, with every mark a row can carry. */
function Tree({ width }: { width?: number }) {
  const [open, setOpen] = React.useState(true);
  const [repo, setRepo] = React.useState(true);
  const [picked, setPicked] = React.useState("roadmap.md");
  const file = (label: string) => ({ label, selected: picked === label, render: <Place onClick={() => setPicked(label)} />, menu: <RowMenu name={label} /> });
  const team = teamOf("Development");
  return (
    <Panel width={width}>
      <div className="flex flex-col gap-1">
        <TeamBox vars={team.vars}>
          <TeamBoxHead icon={team.icon} name="Development" open={open} onToggle={() => setOpen(!open)} render={<Place />} menu={<RowMenu name="Development" />} />
          {open ? (
            <>
              <TeamBoxRow icon={<ColorIcon name="repo" />} open={repo} onToggle={() => setRepo(!repo)} count="2 open" {...file("acme-app")} />
              {repo ? (
                <>
                  <TeamBoxRow level={2} tag={<ChangeTags size="row" tags={LINES} />} {...file("Slow customer list")} />
                  <TeamBoxRow level={2} working {...file("Invite emails bounce")} />
                </>
              ) : null}
              <TeamBoxRow icon={<ColorIcon name="doc" />} tag={<ChangeTags size="row" tags={WAITING} />} {...file("roadmap.md")} />
              <TeamBoxRow icon={<ColorIcon name="sheets" />} tag={<Tag tone="blue" size="row">2 rows</Tag>} {...file("bugs-that-hurt-customers.csv")} />
              <TeamBoxRow icon={<ColorIcon name="designs" />} working="Otterflo is drawing this" {...file("Invite screen")} />
            </>
          ) : null}
        </TeamBox>
        <TeamBox vars={teamOf("Marketing").vars}>
          <TeamBoxHead icon={teamOf("Marketing").icon} name="Marketing" open={false} onToggle={() => {}} count={41} />
        </TeamBox>
      </div>
    </Panel>
  );
}

function Filter() {
  const [picked, setPicked] = React.useState("Customer Success");
  const heads = [
    { name: "General" },
    { name: "Sales", count: 38, logos: <ColorIcon name="crm" size={16} /> },
    { name: "Customer Success", count: 52 },
    { name: "Development", count: 27 },
    { name: "Marketing", count: 41 },
  ] as const;
  return (
    <Panel>
      <PanelHeading>Team Folders</PanelHeading>
      <div className="flex flex-col gap-1">
        {heads.map(({ name, ...head }) => (
          <TeamBox key={name} vars={teamOf(name).vars} selected={picked === name}>
            <TeamBoxHead icon={teamOf(name).icon} name={name} onClick={() => setPicked(name)} {...head} />
          </TeamBox>
        ))}
      </div>
    </Panel>
  );
}

export function PanelBoard() {
  return (
    <BoardBody>
      <Group title="Rows" note="PanelRow, PanelHeading, PanelNew. A row is one link or one button; a switch or a menu at its end works by itself. A heading and a row with `open` fold what is under them.">
        <div className="flex flex-wrap items-start gap-6">
          <Rows />
          <Specimen label="Team folders as a filter: TeamBox with only a head">
            <Filter />
          </Specimen>
        </div>
      </Group>
      <Group title="Every state" note="The menu comes where the count was and nothing moves. Selected keeps its weight.">
        <div className="flex flex-wrap items-start gap-6">
          <RowStates kind="panel" />
          <RowStates kind="team" />
        </div>
      </Group>
      <Group title="Team folders as a tree" note="TeamBox, TeamBoxHead, TeamBoxRow. Under 260 a tag with an icon keeps only its icon; counts and names never wrap.">
        <div className="flex flex-wrap items-start gap-6">
          {[320, 280, 260, 240, 200].map((width) => (
            <Specimen key={width} label={`${width}`}>
              <Tree width={width} />
            </Specimen>
          ))}
        </div>
      </Group>
    </BoardBody>
  );
}

/* ---------- Page header and titles ---------- */

/** A page of one width. */
export function Page({ width, children, className }: { width: number; children: React.ReactNode; className?: string }) {
  return (
    <div className="w-fit max-w-full overflow-hidden rounded-lg border border-border" data-page={width}>
      <div className={cn("@container/page max-w-full bg-background", className)} style={{ width }}>
        {children}
      </div>
    </div>
  );
}

const MoreMenu = () => (
  <DropdownMenu>
    <DropdownMenuTrigger render={<HeaderButton label="More" />} />
    <DropdownMenuContent align="end">
      <DropdownMenuItem>Copy link</DropdownMenuItem>
      <DropdownMenuItem>Download</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
);

function FileHeader() {
  return (
    <PageHeader
      actions={
        <>
          <HeaderTime time={pageTime(at(27, 16, 40), NOW)} label="Changed by Riley Moore, Sunday at 4:40 PM" render={<Place />} />
          <MoreMenu />
        </>
      }
      onClose={() => {}}
      closeLabel="Close the page"
    >
      <Crumbs
        items={[
          { icon: teamOf("Development").icon, label: "Development", render: <Place /> },
          { icon: <ColorIcon name="project" />, label: "January release", render: <Place /> },
          { icon: <ColorIcon name="doc" />, label: "bugs-that-hurt-customers.md" },
        ]}
      />
    </PageHeader>
  );
}

function ViewHeader() {
  const [view, setView] = React.useState<"board" | "list">("board");
  return (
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
          <MoreMenu />
        </>
      }
      onClose={() => {}}
      closeLabel="Close the page"
    >
      <Crumbs items={[{ icon: <ColorIcon name="project" />, label: "January release" }]} />
    </PageHeader>
  );
}

const ACCOUNTS = (
  <>
    <DropdownMenuItem>
      <ColorIcon name="plugins" /> Acme Slack
    </DropdownMenuItem>
    <DropdownMenuItem>
      <ColorIcon name="plugins" /> Acme Support
      <Tag tone="amber" className="ml-auto">
        Sign in again
      </Tag>
    </DropdownMenuItem>
    <DropdownMenuSeparator />
    <DropdownMenuItem>
      <HugeiconsIcon icon={PlusSignIcon} strokeWidth={1.5} /> Connect another Slack
    </DropdownMenuItem>
  </>
);

const SETTINGS = ["Look", "People", "Agent rules", "Billing"].map((page) => <DropdownMenuItem key={page}>{page}</DropdownMenuItem>);

/** The last place opens its other accounts, the first one the pages beside this one. */
const ListHeaders = () => (
  <>
    <PageHeader actions={<MoreMenu />}>
      <Crumbs
        items={[
          { icon: <ColorIcon name="plugins" />, label: "Plugins", render: <Place /> },
          { icon: <ColorIcon name="chats" />, label: "Acme Slack", menu: ACCOUNTS },
        ]}
      />
    </PageHeader>
    <PageHeader>
      <Crumbs
        items={[
          { icon: Settings02Icon, label: "Settings", menu: SETTINGS },
          { label: "Notifications and quiet hours" },
        ]}
      />
    </PageHeader>
  </>
);

const Titles = () => (
  <div className="flex flex-col gap-1 px-6 py-5">
    <PageTitle
      count="11 of 23 tasks"
      actions={
        <>
          <Button size="page" variant="outline">
            <HugeiconsIcon icon={PlayIcon} strokeWidth={1.75} data-icon="inline-start" />
            Run now
          </Button>
          <Button size="page">Send it</Button>
        </>
      }
    >
      Due this week
    </PageTitle>
    <DetailLine>
      <span>Riley Moore</span>
      <span>Every Monday at 9:00 AM Eastern</span>
      <span>4 pages</span>
    </DetailLine>
    <SectionTitle action={<Place>See all 7</Place>} className="mt-4">
      Past runs
    </SectionTitle>
    <PageTitle as="h2" icon={teamOf("Development").icon} count="3 projects" className="mt-6">
      Development
    </PageTitle>
    <SectionTitle note="Monday, December 28" className="mt-4">
      Today
    </SectionTitle>
  </div>
);

export function PageBoard() {
  return (
    <BoardBody>
      <Group
        title="Page header"
        note="PageHeader, Crumbs, HeaderTime, HeaderButton. With no room left the places before the last fold into “…”, from the outside in. Then the words of the time go, then those of a view switch. The last place is cut last."
      >
        <div className="flex flex-wrap items-start gap-x-6 gap-y-5">
          {[1100, 700, 500, 400, 320, 280, 260, 240, 200].map((width) => (
            <Specimen key={width} label={`${width}`} className="max-w-full">
              <div className="flex flex-col gap-2">
                <Page width={width}>
                  <FileHeader />
                </Page>
                {width < 600 ? (
                  <Page width={width}>
                    <ViewHeader />
                  </Page>
                ) : null}
              </div>
            </Specimen>
          ))}
        </div>
      </Group>
      <Group title="A place that opens a list" note="Crumbs, an item with a menu: several accounts of one app, the pages of Settings. Folded, its list is a menu inside “…”.">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-5">
          {[500, 320, 220].map((width) => (
            <Specimen key={width} label={`${width}`} className="max-w-full">
              <Page width={width}>
                <ListHeaders />
              </Page>
            </Specimen>
          ))}
        </div>
      </Group>
      <Group title="Titles" note="PageTitle, DetailLine, SectionTitle. A title is never cut: it takes a second line, and its buttons go under it. A team's page has its icon in front.">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-5">
          {[700, 400, 320, 240].map((width) => (
            <Specimen key={width} label={`${width}`} className="max-w-full">
              <Page width={width}>
                <Titles />
              </Page>
            </Specimen>
          ))}
        </div>
      </Group>
    </BoardBody>
  );
}

/* ---------- Status ---------- */

const TONES: readonly { tone: TagTone; words: string; when: string }[] = [
  { tone: "green", words: "Merged", when: "It worked: added, merged, sent" },
  { tone: "red", words: "Didn’t work", when: "It is gone or it failed" },
  { tone: "blue", words: "2 rows", when: "It changed" },
  { tone: "amber", words: "Waiting for you", when: "It waits for the person reading, and nothing else" },
  { tone: "gray", words: "In review", when: "Nothing to do about it" },
];

const CHANGES = [
  { what: "It waits for you", tags: WAITING },
  { what: "Its pull request is merged", tags: changeTags({ merged: true }) },
  { what: "Lines were counted", tags: LINES },
  { what: "Many lines", tags: changeTags({ changes: { added: 1204, removed: 38_100, files: 90 } }) },
  { what: "Some files", tags: changeTags({ changes: { added: null, removed: null, files: 3 } }) },
  { what: "One file", tags: changeTags({ changes: { added: null, removed: null, files: 1 } }) },
] as const;

export function StatusBoard() {
  return (
    <BoardBody>
      <Group title="Tags" note="Tag. A status is a tag and never plain text: 20 high on a page, 14 in a side panel's second line.">
        <div className="grid grid-cols-[repeat(2,minmax(118px,max-content))_1fr] items-center gap-x-3 gap-y-2.5 text-xs text-muted-foreground">
          {TONES.map(({ tone, words, when }) => (
            <React.Fragment key={tone}>
              <span className="flex">
                <Tag tone={tone}>{words}</Tag>
              </span>
              <span className="flex">
                <Tag tone={tone} size="row">
                  {words}
                </Tag>
              </span>
              <span>{when}</span>
            </React.Fragment>
          ))}
        </div>
      </Group>
      <Group title="What changed" note="changeTags picks the most useful fact and ChangeTags draws it (features/changes).">
        <div className="grid grid-cols-[repeat(2,minmax(118px,max-content))_1fr] items-center gap-x-3 gap-y-2.5 text-xs text-muted-foreground">
          {CHANGES.map(({ what, tags }) => (
            <React.Fragment key={what}>
              <span className="flex">
                <ChangeTags tags={tags} />
              </span>
              <span className="flex">
                <ChangeTags tags={tags} size="row" />
              </span>
              <span>{what}</span>
            </React.Fragment>
          ))}
        </div>
      </Group>
      <Group title="An agent at work" note="WorkingDots, and nothing else moves. Still when the system asks for less motion.">
        <div className="flex items-center gap-8 text-sm">
          <span className="flex items-center gap-2">
            Invite emails bounce <WorkingDots />
          </span>
          <span className="flex items-center gap-2.5 text-muted-foreground">
            <WorkingDots size={20} label="" /> Reading your bugs
          </span>
        </div>
      </Group>
      <Group title="What changed last" note="ChangedBar stands beside it and is as tall. DayLine is where one day ends and the next begins.">
        <div className="flex max-w-[420px] flex-col gap-4 text-sm">
          <DayLine>Friday</DayLine>
          <div className="flex gap-3">
            <ChangedBar label="Changed by Otterflo, 8:49 AM" />
            <p className="py-0.5">Start with the customer, then say what hurts them. This rule is new since this morning, so it has the bar.</p>
          </div>
          <DayLine>Today</DayLine>
        </div>
      </Group>
    </BoardBody>
  );
}

/* ---------- Buttons and choices ---------- */

const BUTTONS = [
  { size: "page", label: "36, a page's own actions" },
  { size: "lg", label: "32, sign-in and onboarding" },
  { size: "default", label: "28, everywhere else" },
  { size: "sm", label: "24, dense rows" },
] as const;

function Look({ theme, name }: { theme: "light" | "dark"; name: string }) {
  return (
    <RadioCard value={theme} className="gap-2 p-2.5">
      <span className={cn(theme, "flex h-16 w-28 items-end rounded-md border border-border bg-background p-2")}>
        <span className="h-2 w-10 rounded-full bg-primary" />
      </span>
      <span className="text-sm">{name}</span>
    </RadioCard>
  );
}

export function ChoicesBoard() {
  const [view, setView] = React.useState<"board" | "list" | "calendar">("board");
  const [size, setSize] = React.useState<"small" | "large">("small");
  const [on, setOn] = React.useState(true);
  const [look, setLook] = React.useState("light");
  return (
    <BoardBody>
      <Group title="Buttons" note="Button. One filled button on a page. The others are white with an edge, gray, or plain.">
        <div className="flex flex-col gap-3">
          {BUTTONS.map(({ size: height, label }) => (
            <div key={height} className="flex flex-wrap items-center gap-2.5">
              <span className="w-[170px] text-xs text-muted-foreground">{label}</span>
              <Button size={height}>Send it</Button>
              <Button size={height} variant="outline">
                <HugeiconsIcon icon={PlayIcon} strokeWidth={1.75} data-icon="inline-start" />
                Run now
              </Button>
              <Button size={height} variant="secondary">
                Not now
              </Button>
              <Button size={height} variant="ghost">
                Cancel
              </Button>
            </div>
          ))}
          <ShortcutScope className="flex flex-wrap items-center gap-2.5">
            <span className="w-[170px] text-xs text-muted-foreground">With its key (showShortcut)</span>
            <Button size="page" shortcut="mod+enter" showShortcut>
              Send it
            </Button>
            <Button shortcut="mod+enter" showShortcut>
              Send it
            </Button>
            <Button size="sm" variant="outline" shortcut="escape" showShortcut>
              Cancel
            </Button>
          </ShortcutScope>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="w-[170px] text-xs text-muted-foreground">Saving, off</span>
            <Button loading>Saving</Button>
            <Button disabled>Send it</Button>
            <Button variant="outline" disabled>
              Run now
            </Button>
          </div>
        </div>
      </Group>
      <Group title="Choosing how to see it" note="Segmented is for two to four ways to see one thing, Tabs for the parts of a page. What is picked is raised, at the same weight.">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Segmented
            label="View"
            value={view}
            onChange={setView}
            items={[
              { value: "board", label: "Board", icon: KanbanIcon },
              { value: "list", label: "List", icon: LeftToRightListBulletIcon },
              { value: "calendar", label: "Calendar", icon: Calendar03Icon, disabled: true },
            ]}
          />
          <Segmented
            label="Size"
            value={size}
            onChange={setSize}
            items={[
              { value: "small", label: "Small" },
              { value: "large", label: "Large" },
            ]}
          />
          <Tabs defaultValue="chat">
            <TabsList>
              <TabsTrigger value="chat">Chat</TabsTrigger>
              <TabsTrigger value="files">Files</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>
          </Tabs>
          <Tabs defaultValue="members" className="w-[260px]">
            <TabsList variant="line">
              <TabsTrigger value="members">Members</TabsTrigger>
              <TabsTrigger value="access">Access</TabsTrigger>
              <TabsTrigger value="activity">Activity</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </Group>
      <Group title="A choice that opens" note="ChoiceButton says what is picked. Give it to a menu's or a popover's trigger. `ghost` is only words until you point at it.">
        <div className="flex flex-wrap items-center gap-3">
          <DropdownMenu>
            <DropdownMenuTrigger render={<ChoiceButton icon={UserMultipleIcon}>Everyone</ChoiceButton>} />
            <DropdownMenuContent>
              <DropdownMenuItem>Everyone</DropdownMenuItem>
              <DropdownMenuItem>Avery Cole</DropdownMenuItem>
              <DropdownMenuItem>Otterflo</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ChoiceButton icon={Clock01Icon}>{`Mondays, ${DIGEST}`}</ChoiceButton>
          <ChoiceButton size="lg" icon={UserMultipleIcon}>
            Used by everyone
          </ChoiceButton>
          <DropdownMenu>
            <DropdownMenuTrigger render={<ChoiceButton variant="ghost">Newest first</ChoiceButton>} />
            <DropdownMenuContent>
              <DropdownMenuItem>Newest first</DropdownMenuItem>
              <DropdownMenuItem>By name</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ChoiceButton disabled>This week</ChoiceButton>
          <span className="w-[150px]">
            <ChoiceButton icon={UserMultipleIcon}>Everyone in Customer Success</ChoiceButton>
          </span>
        </div>
      </Group>
      <Group title="On and off" note="Switch, and its small size in menus and in rows of 28 and less. Checkbox and RadioCard are for forms and settings.">
        <div className="flex flex-wrap items-center gap-6">
          <Switch checked={on} onCheckedChange={setOn} aria-label="Run it" />
          <Switch checked={!on} onCheckedChange={(next) => setOn(!next)} aria-label="Pause it" />
          <Switch disabled aria-label="Off" />
          <Switch disabled checked aria-label="On" />
          <Switch size="sm" checked={on} onCheckedChange={setOn} aria-label="Run it, small" />
          <Switch size="sm" checked={!on} onCheckedChange={(next) => setOn(!next)} aria-label="Pause it, small" />
          <Checkbox defaultChecked aria-label="Everyone" />
          <Checkbox aria-label="Nobody" />
          <RadioGroup value={look} onValueChange={(value) => setLook(String(value))} aria-label="Look" className="flex gap-3">
            <Look theme="light" name="Light" />
            <Look theme="dark" name="Dark" />
          </RadioGroup>
        </div>
      </Group>
      <Group title="Badges" note="Badge, 18 high, for a mark on a setting, a plan or a plugin. What state a thing is in is a Tag.">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">Draft</Badge>
          <Badge variant="tint">New</Badge>
          <Badge variant="success">Connected</Badge>
          <Badge variant="warning">Sign in again</Badge>
          <Badge variant="destructive">Failed</Badge>
          <Badge variant="outline">12</Badge>
        </div>
      </Group>
    </BoardBody>
  );
}

/* ---------- Things and people ---------- */

/** A stand-in for a preview of the thing. */
const Preview = () => (
  <svg viewBox="0 0 64 64" className="light size-full" aria-hidden>
    <rect width="64" height="64" className="fill-agent-tint" />
    <rect x="12" y="14" width="40" height="36" rx="6" className="fill-background" />
    <rect x="18" y="38" width="28" height="6" rx="3" className="fill-agent" />
  </svg>
);

const PEOPLE = ["Blake Parker", "Casey Reed", "Avery Cole", "Quinn Foster"] as const;

export function ThingsBoard() {
  const [pointed, setPointed] = React.useState(true);
  return (
    <BoardBody>
      <Group title="A thing named in a chat" note="ThingCard. A link, a button, or neither: then it only says what it is.">
        <div className="grid max-w-[760px] grid-cols-2 gap-3">
          <ThingCard icon={<ColorIcon name="tasks" />} title="Help article: exports" tags={<Tag tone="gray">In review</Tag>} render={<Place />} />
          <ThingCard icon={<ColorIcon name="doc" />} title="roadmap.md" note="Development" tags={<ChangeTags tags={LINES} />} render={<Place />} />
          <ThingCard icon={<ColorIcon name="routines" />} title="Weekly bug digest" note="Mondays, 8:38 AM" onClick={() => {}} />
          <ThingCard icon={<ColorIcon name="sheets" />} title="bugs-that-hurt-our-largest-customers-first.csv" note="Customer Success" tags={<Tag tone="blue">2 rows</Tag>} render={<Place />} />
          <ThingCard icon={<ColorIcon name="tasks" />} title="Exports email" tags={<ChangeTags tags={WAITING} />} pointed={pointed} aria-pressed={pointed} onClick={() => setPointed(!pointed)} />
          <ThingCard icon={<ColorIcon name="tasks" />} title="Pointer or keyboard on it" onClick={() => {}} data-preview="hover" />
          <ThingCard icon={<ColorIcon name="file" />} title="old-export.zip" note="Not here anymore" />
          <ThingCard icon={<ColorIcon name="tasks" />} title="Off" onClick={() => {}} disabled />
          <ThingCard picture={<Preview />} icon={<ColorIcon name="designs" />} title="Invite screen" note="4 frames" tags={<Tag tone="blue">Changed</Tag>} render={<Place />} />
          <ThingCard picture={<Preview />} icon={<ColorIcon name="designs" />} title="Invite screen for the January release, second try" note="Development, January release" tags={<ChangeTags tags={WAITING} />} pointed render={<Place />} />
        </div>
      </Group>
      <Group title="With something to do about it" note="ThingCard with a menu. ··· lies over the tags on hover, on keyboard focus and while it is open, and beside them on a touch screen. A click on it never opens the thing.">
        <div className="grid max-w-[760px] grid-cols-2 gap-3">
          <ThingCard icon={<ColorIcon name="doc" />} title="roadmap.md" note="Development" tags={<ChangeTags tags={LINES} />} render={<Place />} menu={<RowMenu name="roadmap.md" />} />
          <ThingCard icon={<ColorIcon name="doc" />} title="The pointer is on it" note="Development" tags={<ChangeTags tags={LINES} />} render={<Place />} menu={<RowMenu name="this card" />} data-preview="hover" />
          <ThingCard icon={<ColorIcon name="doc" />} title="No tags, and a note" note="Customer Success, the January release" render={<Place />} menu={<RowMenu name="this card" />} data-preview="hover" />
          <ThingCard icon={<ColorIcon name="file" />} title="old-export.zip" note="Not here anymore" menu={<RowMenu name="old-export.zip" />} />
          <ThingCard picture={<Preview />} icon={<ColorIcon name="designs" />} title="Invite screen" note="4 frames" tags={<Tag tone="blue">Changed</Tag>} render={<Place />} menu={<RowMenu name="Invite screen" />} />
          <ThingCard picture={<Preview />} icon={<ColorIcon name="designs" />} title="Invite screen" note="4 frames" tags={<Tag tone="blue">Changed</Tag>} pointed render={<Place />} menu={<RowMenu name="Invite screen" />} data-preview="hover" />
        </div>
      </Group>
      <Group title="People and agents" note="Face: a picture, else initials on gray. An agent has a face too: Otterflo’s own, and one plain face for all others.">
        <div className="flex flex-wrap items-center gap-6">
          {([28, 24, 22, 20] as const).map((size) => (
            <span key={size} className="flex items-center gap-1.5">
              {PEOPLE.map((name) => (
                <Face key={name} name={name} size={size} />
              ))}
              <Face agent={{ harness: "otterflo", name: "Otterflo" }} size={size} />
              <Face agent={{ harness: "codex", name: "Codex" }} size={size} />
              <Caption className="ml-1">{size}</Caption>
            </span>
          ))}
        </div>
      </Group>
      <Group title="Someone to pick" note="PersonMenu, of the web app (features/people): you, then people by name, then agents, then no one. It knows the workspace’s people; the button is yours.">
        <PersonMenus />
      </Group>
      <Group title="What belongs together" note="SoftPanel. A thing you act on is a Card.">
        <SoftPanel title="When it runs" className="max-w-[420px]">
          <p className="text-muted-foreground">Mondays at {DIGEST}. The next one is on January 4.</p>
          <div className="flex items-center gap-2">
            <Switch defaultChecked aria-label="Runs by itself" /> On
          </div>
        </SoftPanel>
      </Group>
    </BoardBody>
  );
}

/* ---------- Pointing and asking ---------- */

const RULES = [
  "Read every bug since last Monday and count the customers it hurts.",
  "Start with the customer, then say what hurts them.",
  "Say when it was fixed, or how far the fix is.",
];

/** The app's own mic goes here (features/dictation). */
const Mic = () => (
  <Button variant="ghost" size="icon" aria-label="Dictate">
    <HugeiconsIcon icon={Mic01Icon} strokeWidth={1.5} />
  </Button>
);

function PointAndAsk() {
  const [pointed, setPointed] = React.useState<number | null>(1);
  const [text, setText] = React.useState("Say who’s already been told");
  const [sent, setSent] = React.useState<string | null>(null);
  const send = () => {
    setSent(text);
    setText("");
    setPointed(null);
  };
  return (
    <div className="flex max-w-[520px] flex-col gap-1">
      {RULES.map((rule, index) => (
        <React.Fragment key={rule}>
          <Pointable
            pointed={pointed === index}
            label={`Rule ${index + 1}`}
            onPoint={() => setPointed(pointed === index ? null : index)}
            className="rounded-md px-2.5 py-1.5"
          >
            {rule}
          </Pointable>
          {pointed === index ? (
            <AskHere
              value={text}
              onChange={setText}
              onSend={send}
              onCancel={() => setPointed(null)}
              placeholder="Say what to change"
              onAddImage={() => {}}
              mic={<Mic />}
              className="mt-1.5 mb-3 ml-2.5"
            />
          ) : null}
        </React.Fragment>
      ))}
      {sent ? <p className="px-2.5 text-xs text-muted-foreground">Sent: {sent}</p> : null}
    </div>
  );
}

function Ask(props: Partial<React.ComponentProps<typeof AskHere>>) {
  const [value, setValue] = React.useState(props.value ?? "");
  return <AskHere placeholder="Say what to change" onSend={() => setValue("")} {...props} value={value} onChange={setValue} />;
}

/** Two lines of a page, one with a question about it. */
function AskedAbout({ width }: { width: number }) {
  const [opened, setOpened] = React.useState(false);
  return (
    <div style={{ width }}>
      {[
        ["Exports people can schedule", "Nine customers asked this month"],
        ["Invites to one team folder", "Four customers asked"],
      ].map(([line, note], index) => (
        <div key={line} className="flex min-h-14 items-center gap-3 border-b border-line-subtle">
          <div className="min-w-0 flex-1">
            <p className="truncate">{line}</p>
            <p className="truncate text-xs text-muted-foreground">{note}</p>
          </div>
          {index === 0 ? (
            <QuestionChip label="Move to January 18?" onOpen={() => setOpened(!opened)} aria-expanded={opened} />
          ) : (
            <QuestionChip label="Should the person who invites see who has joined already?" agent={{ harness: "codex", name: "Codex" }} onOpen={() => {}} className="max-w-[50%]" />
          )}
        </div>
      ))}
      {opened ? <p className="pt-2 text-xs text-muted-foreground">The answers open here, the same ones as in the chat.</p> : null}
    </div>
  );
}

export function PointingBoard() {
  return (
    <BoardBody>
      <Group title="Point at it, then say it" note="Pointable puts the ring on what you click; its own links and buttons keep their click. AskHere floats beside it. ↵ sends, ⇧↵ is a new line, Esc puts it away.">
        <PointAndAsk />
      </Group>
      <Group title="The small message box" note="AskHere">
        <div className="grid max-w-[920px] grid-cols-[repeat(auto-fill,minmax(300px,1fr))] items-start gap-x-6 gap-y-8 rounded-lg bg-canvas px-5 py-7">
          <Specimen label="Nothing typed">
            <Ask onAddImage={() => {}} mic={<Mic />} />
          </Specimen>
          <Specimen label="On its way">
            <Ask value="Make the button say Send" sending onAddImage={() => {}} mic={<Mic />} />
          </Specimen>
          <Specimen label="On a design, pointing up" className="gap-5">
            <Ask value="Make the button say Send" arrow={115.5} onAddImage={() => {}} mic={<Mic />} />
          </Specimen>
          <Specimen label="A longer message" className="gap-5">
            <Ask value="Two columns when there is room, and put the customer’s name first so it is easy to find" arrow />
          </Specimen>
        </div>
      </Group>
      <Group title="A question at its place" note="QuestionChip, beside the line it is about. It opens the answers, and never answers by itself.">
        <div className="flex flex-wrap items-start gap-8">
          <AskedAbout width={640} />
          <AskedAbout width={330} />
        </div>
      </Group>
      <Group title="The ring alone" note="pointedRing, class names for what draws itself: a table's row, a shape. It lies on the thing's own edge.">
        <div className="flex flex-wrap gap-3 text-sm">
          <span className={cn("rounded-md border border-line-raised px-3 py-1.5", pointedRing)}>Kestrel</span>
          <span className="rounded-md border border-line-raised px-3 py-1.5">Pinecrest</span>
        </div>
      </Group>
    </BoardBody>
  );
}

/* ---------- Empty pages ---------- */

export function EmptyBoard() {
  return (
    <BoardBody>
      <Group title="Nothing here yet" note="EmptyState: a colorful icon or one picture, one line, and the one thing to do next.">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
          <div className="flex min-h-[400px] flex-col rounded-lg border border-border">
            <PageHeader>
              <Crumbs items={[{ icon: <ColorIcon name="chats" />, label: "Chats" }]} />
            </PageHeader>
            <EmptyState
              icon={<ColorIcon name="chats" size={72} />}
              title="No chats yet"
              ask={{ value: "Which bugs hurt the most?", onSend: () => {} }}
            />
          </div>
          <div className="flex min-h-[400px] flex-col rounded-lg border border-border">
            <PageHeader>
              <Crumbs items={[{ icon: <ColorIcon name="inbox" />, label: "Inbox" }]} />
            </PageHeader>
            <EmptyState
              picture={<OtterFace size={150} />}
              title="You’re all caught up"
              note="What needs you shows up here."
              action={
                <Button size="page">
                  <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.75} data-icon="inline-start" />
                  See what changed today
                </Button>
              }
            />
          </div>
        </div>
      </Group>
    </BoardBody>
  );
}

/* ---------- Times ---------- */

const MOMENTS = [at(28, 8, 41), at(27, 16, 40), at(25, 18, 12), at(3, 9), new Date(2025, 11, 3, 9).toISOString(), at(31, 9)];

const DUE = ["2026-12-25", "2026-12-28", "2026-12-30", "2027-01-22", "2027-08-03"].map((day) => dueDay(day, NOW));
const DUE_TONE = { late: "text-destructive", today: "text-foreground", plain: "text-muted-foreground" } as const;

export function TimesBoard() {
  return (
    <BoardBody>
      <Group title="Times" note="lib/time.ts. It is Monday, December 28, 2026, 9:02 AM. rowTime is for a narrow list, pageTime for a page and its header, withZone for what leaves the app.">
        <div className="grid w-fit grid-cols-[repeat(4,auto)] gap-x-8 gap-y-1.5 text-sm">
          {["rowTime", "pageTime", "dayTitle", "withZone"].map((name) => (
            <Caption key={name}>{name}</Caption>
          ))}
          {MOMENTS.map((moment) => (
            <React.Fragment key={moment}>
              <span>{rowTime(moment, NOW)}</span>
              <span>{pageTime(moment, NOW)}</span>
              <span>{dayTitle(moment, NOW)}</span>
              <span>{withZone(moment, NOW)}</span>
            </React.Fragment>
          ))}
        </div>
        <DetailLine>
          <span>{sinceTitle(at(25, 18), NOW)}</span>
          <span>{sinceTitle(null, NOW)}</span>
          <span>{runTime(at(28, 9, 1), NOW)}</span>
          <span>{runTime(at(28, 7, 58), NOW)}</span>
        </DetailLine>
      </Group>
      <Group title="Due dates and days" note="dueDay says when something has to be done, and in which tone. dayGroups puts what a list holds under its days.">
        <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
          {DUE.map(({ text, tone }) => (
            <span key={text} className={DUE_TONE[tone]}>
              {text}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
          {dayGroups(MOMENTS.slice(0, 5), (moment) => moment, NOW).map(({ title, items }) => (
            <div key={title} className="flex flex-col gap-1">
              <Caption>{title}</Caption>
              {items.map((moment) => (
                <span key={moment}>{pageTime(moment, NOW)}</span>
              ))}
            </div>
          ))}
        </div>
      </Group>
    </BoardBody>
  );
}
