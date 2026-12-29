import * as React from "react";
import { AskButton, askable } from "@otterflo/ui/components/ask-button";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Face } from "@otterflo/ui/components/face";
import { Fact } from "@otterflo/ui/components/fact";
import { FactList } from "@otterflo/ui/components/fact-list";
import { ListRow } from "@otterflo/ui/components/list-row";
import { OpenRow } from "@otterflo/ui/components/open-row";
import { OtterFace } from "@otterflo/ui/components/otter-face";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { StateLine } from "@otterflo/ui/components/state-line";
import { Steps } from "@otterflo/ui/components/steps";
import { Tag } from "@otterflo/ui/components/tag";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { ArrowRight01Icon, BubbleChatIcon, Calendar03Icon, Edit02Icon, GitBranchIcon, HistoryIcon, HugeiconsIcon, Search01Icon, TestTube01Icon } from "@otterflo/ui/lib/icons";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { cn } from "@otterflo/ui/lib/utils";
import { changeTags, ChangeTags } from "@/features/changes/change-tags";
import { rowTime } from "@/lib/time";
import { BoardBody, Group, Specimen } from "./gallery-kit";
import { Page, RowMenu } from "./parts-boards";
import { at, NOW, Place, teamOf, type TeamName } from "./parts-story";

/* ---------- Rows on a page ---------- */

/** An icon in a row's second line, as wide as its slot there. */
const Small = ({ name }: { name: ColorIconName }) => <ColorIcon name={name} size={14} />;

const lines = (added: number, removed: number) => <ChangeTags tags={changeTags({ changes: { added, removed, files: 2 } })} />;

const placeOf = (name: TeamName) => ({ name, icon: teamOf(name, 14).icon });

type Row = Omit<React.ComponentProps<typeof ListRow>, "render" | "menu" | "onAsk">;

const CHANGED: readonly Row[] = [
  {
    title: "The customer list opens faster",
    picture: <OtterFace size={28} aria-hidden />,
    icon: <Small name="repo" />,
    note: ["acme-app", <Place key="chat">Otterflo, for you</Place>],
    tags: lines(64, 21),
    place: placeOf("Development"),
    time: rowTime(at(28, 8, 12), NOW),
  },
  {
    title: "Two bugs from customers",
    picture: <Face name="Riley Moore" aria-hidden />,
    icon: <Small name="sheets" />,
    note: ["bugs", "Riley Moore"],
    tags: lines(2, 0),
    place: placeOf("Development"),
    time: "Sun 4:40 PM",
  },
  {
    title: "Moved the invite screen to January",
    picture: <Face name="Casey Reed" aria-hidden />,
    icon: <Small name="doc" />,
    note: ["roadmap", "Casey Reed"],
    tags: <Tag tone="blue">1 change</Tag>,
    place: placeOf("Development"),
    time: "Fri 6:30 PM",
  },
  {
    title: "Exports keep customers’ notes again",
    picture: <Face name="Blake Parker" aria-hidden />,
    icon: <Small name="repo" />,
    note: ["acme-app", "You"],
    tags: <Tag tone="green">Merged</Tag>,
    place: placeOf("Customer Success"),
    time: "Fri 6:12 PM",
  },
];

/** What changed, as on Home. One of them can be pointed at. */
function Changed({ rows = CHANGED }: { rows?: readonly Row[] }) {
  const [pointed, setPointed] = React.useState<string | null>(null);
  return (
    <div>
      <SectionTitle
        className="px-1"
        action={
          <Place className="flex items-center gap-1.5">
            <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.75} className="size-3.5" />
            History
          </Place>
        }
      >
        Changed since Friday
      </SectionTitle>
      {rows.map((row) => (
        <ListRow
          key={row.title}
          {...row}
          render={<Place />}
          pointed={pointed === row.title}
          onAsk={() => setPointed(pointed === row.title ? null : row.title)}
          menu={<RowMenu name={row.title} />}
        />
      ))}
    </div>
  );
}

const branch = (name: string) => (
  <Tag tone="gray" icon={GitBranchIcon}>
    {name}
  </Tag>
);

function Working() {
  return (
    <div>
      <SectionTitle className="px-1">Working now</SectionTitle>
      <ListRow title="Invite emails bounce" note="Running the tests, 88 of 212" working tags={branch("fix/invite-bounce")} place={placeOf("Development")} time="4m 12s" render={<Place />} />
      <ListRow title="Dates show in UTC" note="Editing format-date.ts" working tags={branch("fix/local-dates")} place={placeOf("Development")} time="1m 05s" render={<Place />} />
      <ListRow title="Weekly bug digest" note="Reading 14 new rows" working="Otterflo is reading the new bugs" place={placeOf("Development")} time="38s" render={<Place />} />
    </div>
  );
}

const ROW_STATES: readonly ({ title: string; "data-preview"?: string } & Partial<Row>)[] = [
  { title: "At rest" },
  { title: "Pointer or keyboard on it", "data-preview": "hover" },
  { title: "Pressed", "data-preview": "pressed" },
  { title: "Pointed at", pointed: true },
  { title: "No picture", picture: undefined },
  { title: "No time yet", time: undefined },
  { title: "Nothing but a name", picture: undefined, icon: undefined, note: undefined, tags: undefined, place: undefined, time: undefined },
];

/** A line of History: its buttons stand between the words and the folder, and there is no line under it. */
function HistoryRow({ preview }: { preview?: string }) {
  return (
    <ListRow
      title="Moved two bugs to January"
      picture={<OtterFace size={28} aria-hidden />}
      icon={<Small name="doc" />}
      note={["roadmap", <Place key="chat">Otterflo, for you</Place>]}
      place={placeOf("Development")}
      time="8:49 AM"
      actions={
        <>
          <Button variant="outline">Ask for a change</Button>
          <Button variant="outline">Undo just this</Button>
        </>
      }
      divided={false}
      render={<Place />}
      data-preview={preview}
    />
  );
}

/** A few lines of a file, standing in for its changes. */
const Lines = () => (
  <pre className="overflow-x-auto rounded-xl border border-border px-4 py-3 font-mono text-[12px] leading-5">
    {"export function CustomerList({ search }: Props) {\n  const { pages, fetchNextPage } = useCustomers({ search, pageSize: 50 });\n  const end = useInView(fetchNextPage);"}
  </pre>
);

function Files({ first = false }: { first?: boolean }) {
  const [open, setOpen] = React.useState<string | null>(first ? "customer-list.tsx" : null);
  const [pointed, setPointed] = React.useState<string | null>(null);
  const files = [
    { title: "Loads 50 customers at a time", note: "customer-list.tsx", tags: lines(38, 17) },
    { title: "Gets the next 50 as you scroll", note: "use-customers.ts", tags: lines(14, 4) },
    { title: "Checks that search finds everyone", note: "customer-list.test.ts", tags: lines(12, 0) },
  ];
  return (
    <div>
      <SectionTitle className="px-1">What changed</SectionTitle>
      {files.map((file) => (
        <OpenRow
          key={file.note}
          {...file}
          open={open === file.note}
          onToggle={() => setOpen(open === file.note ? null : file.note)}
          pointed={pointed === file.note}
          onAsk={() => setPointed(pointed === file.note ? null : file.note)}
        >
          <Lines />
        </OpenRow>
      ))}
    </div>
  );
}

function States() {
  const [open, setOpen] = React.useState(true);
  return (
    <div className="flex flex-col gap-1">
      <StateLine mark="ok" text="All 6 checks passed" time="8:19 AM" open={false} onToggle={() => {}} />
      <StateLine mark="fail" text="2 of 6 checks failed" time="8:19 AM" open={open} onToggle={() => setOpen(!open)}>
        <Steps
          items={[
            { text: "Types", note: "12s" },
            { text: "Unit tests", note: "3 of 212 don’t pass", state: "failed" },
            { text: "Spelling", note: "2s" },
          ]}
        />
      </StateLine>
      <StateLine mark="running" text="4 of 6 checks are through" time="1m 20s" />
      <StateLine mark="quiet" text="Couldn’t read the checks" />
      <StateLine mark="quiet" icon={BubbleChatIcon} text="3 comments" time="8:24 AM" open={false} onToggle={() => {}} />
      <StateLine mark="quiet" icon={<ColorIcon name="tasks" size={14} />} text="From ACME-142 Slow customer list" tags={<Tag tone="gray">In review</Tag>} onClick={() => {}} />
    </div>
  );
}

const Work = () => (
  <Steps
    items={[
      { icon: <ColorIcon name="sheets" size={14} />, text: "Read bugs" },
      { icon: Search01Icon, text: "Searched customers", note: "14 results" },
      { icon: Edit02Icon, text: "Edited exports-email", tags: <ChangeTags size="row" tags={changeTags({ changes: { added: 3, removed: 1, files: 1 } })} /> },
      { icon: TestTube01Icon, text: "Ran the tests", note: "Couldn’t reach the test server", state: "failed" },
      { text: "Running the tests again", note: "88 of 212", state: "running" },
    ]}
    more={<Place>See every step</Place>}
  />
);

const Facts = () => (
  <FactList
    rows={[
      { label: "To", value: "alex@tidewell.example, sam@kestrel.example, dana@pinecrest.example" },
      { label: "Subject", value: "Your notes are back" },
      { label: "Goes out", value: "Today at 9:30 AM" },
      { label: "Attached", value: "" },
      { label: "Address", value: "https://acme.example/customers/exports?with=notes&since=2026-12-01&format=one-file-with-every-customer" },
      { label: "Where the answers go", value: <Face name="Riley Moore" size={20} /> },
    ]}
  />
);

/** The line under a title, as someone who can change it sees it, and as someone who can't. */
const Known = ({ still = false }: { still?: boolean }) => (
  <div className="flex flex-wrap items-center gap-x-[18px] gap-y-1">
    <Fact still={still} chip="blue" icon={<TaskStatusIcon status="in_progress" className="size-3.5" />} iconSize={14} aria-label="Status: In progress">
      In progress
    </Fact>
    <Fact still={still} icon={<Face name="Riley Moore" size={20} aria-hidden />} iconSize={20} aria-label="Assignee: Riley Moore">
      Riley Moore
    </Fact>
    <Fact still={still} tone="late" icon={Calendar03Icon}>
      Dec 25 · 3 days late
    </Fact>
    {still ? null : <Fact tone="quiet">Add a label</Fact>}
    <Fact tone="quiet" end={ArrowRight01Icon}>
      More
    </Fact>
  </div>
);

/** Two things with a button of their own, and one that lies in another. */
function Askable() {
  const [asked, setAsked] = React.useState<string | null>(null);
  const ask = (what: string) => () => setAsked(what);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start gap-4">
        <div className={cn(askable, "w-[330px] rounded-lg")}>
          <ThingCard icon={<ColorIcon name="doc" />} title="exports-email" note="Customer Success" render={<Place />} />
          <AskButton onAsk={ask("exports-email")} className="top-[11px]" />
        </div>
        <div className={cn(askable, "h-[106px] w-[196px] overflow-hidden rounded-lg border border-border bg-tag-blue")}>
          <Place aria-label="Invite screen" className="absolute inset-0" />
          <AskButton onAsk={ask("Invite screen")} />
        </div>
        <div className={cn(askable, "w-[260px] rounded-lg bg-muted p-3 text-sm")} data-ask="outer">
          A section you can ask about
          <div className={cn(askable, "mt-2 rounded-md border border-line-raised bg-card p-3")} data-ask="inner">
            and a card in it
            <AskButton onAsk={ask("the card")} />
          </div>
          <AskButton onAsk={ask("the section")} />
        </div>
        <Specimen label="Always there">
          <div className="relative h-9 w-24 rounded-md border border-border">
            <AskButton onAsk={ask("this")} className="top-[5px]" />
          </div>
        </Specimen>
      </div>
      <p className="text-xs text-muted-foreground">{asked ? `About ${asked}` : "Nothing yet"}</p>
    </div>
  );
}

export function PageRowsBoard() {
  return (
    <BoardBody>
      <Group title="A thing that leads somewhere" note="ListRow. The whole row is one link. “Ask about this” and ··· come where the time was, and a link in the second line works by itself.">
        <Page width={904} className="flex flex-col gap-6 px-8 py-5">
          <Changed />
          <Working />
        </Page>
      </Group>
      <Group title="Every state">
        <Page width={904} className="px-8 py-5">
          {ROW_STATES.map(({ title, ...props }) => (
            <ListRow key={title} {...CHANGED[0]!} title={title} render={<Place />} onAsk={() => {}} menu={<RowMenu name={title} />} {...props} />
          ))}
          <ListRow title="Not a link" note="It only says what it is" />
        </Page>
      </Group>
      <Group title="With buttons that say what they do" note="ListRow with actions, whose room is always kept.">
        <Page width={904} className="flex flex-col gap-5 px-8 py-5">
          <HistoryRow />
          <HistoryRow preview="hover" />
        </Page>
      </Group>
      <Group title="Narrow" note="Under 700 the folder is only its icon. Under 560 the time stands over the tags, and buttons with words go under the title.">
        <div className="flex flex-wrap items-start gap-6">
          {[699, 559, 400].map((width) => (
            <Specimen key={width} label={`${width}`}>
              <Page width={width} className="flex flex-col gap-4 px-6 py-4">
                <Changed />
                <HistoryRow />
              </Page>
            </Specimen>
          ))}
        </div>
      </Group>
      <Group title="A row that opens in place" note="OpenRow. The line moves down under what it holds.">
        <Page width={644} className="flex flex-col gap-6 px-8 py-5">
          <Files />
          <Files first />
        </Page>
      </Group>
      <Group title="How something went" note="StateLine. The sign in the mark says as much as its color. A check at work isn’t an agent at work.">
        <Page width={644} className="px-8 py-5">
          <States />
        </Page>
      </Group>
      <div className="flex flex-wrap items-start gap-10">
        <Group title="What an agent did" note="Steps." className="w-[360px] border-t-0 pt-0">
          <Work />
        </Group>
        <Group title="Names and values" note="FactList. Values wrap, and a row with nothing in it is left out." className="w-[420px] border-t-0 pt-0">
          <Facts />
        </Group>
        <Group title="In a narrow place" className="w-[260px] border-t-0 pt-0">
          <Work />
          <Facts />
        </Group>
      </div>
      <Group title="What is known of it, under its title" note="Fact. Each is the button that changes it, and only words for someone who can’t.">
        <div className="flex flex-col gap-3">
          <Known />
          <Known still />
        </div>
      </Group>
      <Group title="Ask about this" note="AskButton, on hover and on keyboard focus. Only on the thing you are on, and not on what is around it.">
        <Askable />
      </Group>
    </BoardBody>
  );
}
