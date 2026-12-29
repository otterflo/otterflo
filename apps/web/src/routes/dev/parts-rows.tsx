import * as React from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropRow } from "@otterflo/ui/components/drop-row";
import { Face } from "@otterflo/ui/components/face";
import { FoldRow } from "@otterflo/ui/components/fold-row";
import { OtterFace } from "@otterflo/ui/components/otter-face";
import { PanelItem } from "@otterflo/ui/components/panel-item";
import { PanelHeading } from "@otterflo/ui/components/panel-row";
import { Tag } from "@otterflo/ui/components/tag";
import { TeamBox, TeamBoxHead } from "@otterflo/ui/components/team-box";
import { Clock01Icon, FlashIcon } from "@otterflo/ui/lib/icons";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { changeTags, ChangeTags } from "@/features/changes/change-tags";
import { rowTime } from "@/lib/time";
import { BoardBody, Group, Specimen } from "./gallery-kit";
import { Panel, RowMenu } from "./parts-boards";
import { at, NOW, Place, teamOf } from "./parts-story";

/* ---------- Two lines in a side panel ---------- */

const WAITING = changeTags({ waiting: true });

/** A small icon in a second line, as wide as that line's slot. */
const Small = ({ name }: { name: ColorIconName }) => <ColorIcon name={name} size={11} />;

const lines = (added: number, removed: number) => <ChangeTags size="row" tags={changeTags({ changes: { added, removed, files: 2 } })} />;

type Item = Omit<React.ComponentProps<typeof PanelItem>, "title" | "render" | "menu">;

/** A list whose rows lead somewhere, one of them open. */
function useItems(first: string) {
  const [open, setOpen] = React.useState(first);
  return (title: string, props: Item = {}) => (
    <PanelItem key={title} title={title} selected={open === title} render={<Place onClick={() => setOpen(title)} />} menu={<RowMenu name={title} />} {...props} />
  );
}

function Chats({ width }: { width?: number }) {
  const [archived, setArchived] = React.useState(false);
  const item = useItems("What we ship in January");
  return (
    <Panel width={width}>
      <PanelHeading>Pinned</PanelHeading>
      {item("What we ship in January", {
        face: <Face name="Riley Moore" size={20} />,
        line: { text: "Riley: Could they move up too?" },
        time: rowTime(at(28, 8, 49), NOW),
        endIcon: <Small name="rocket" />,
      })}
      <PanelHeading>Today</PanelHeading>
      {item("Exports email", {
        line: { icon: <Small name="doc" />, text: "exports-email", tags: <ChangeTags size="row" tags={WAITING} /> },
        time: rowTime(at(28, 8, 51), NOW),
        endIcon: <Small name="boat" />,
        unread: true,
      })}
      {item("Weekly bug digest", {
        line: { icon: <Small name="sheets" />, text: "bugs", tags: <Tag tone="blue" size="row">2 rows</Tag> },
        time: rowTime(at(28, 8, 41), NOW),
        endIcon: (
          <>
            <Small name="boat" />
            <Small name="rocket" />
          </>
        ),
      })}
      {item("Slow customer list", { line: { icon: <Small name="repo" />, text: "acme-app", tags: lines(64, 21) }, time: rowTime(at(28, 8, 12), NOW), endIcon: <Small name="rocket" /> })}
      {item("Invite emails bounce", { line: { icon: <Small name="repo" />, text: "acme-app", tags: lines(9, 0) }, working: true, endIcon: <Small name="rocket" /> })}
      <PanelHeading>Friday</PanelHeading>
      {item("Kestrel renewal", { line: { icon: <Small name="doc" />, text: "kestrel-quote" }, time: rowTime(at(25, 16, 20), NOW), endIcon: <Small name="target" />, pinned: true })}
      <FoldRow label="Archived" count={14} open={archived} onToggle={() => setArchived(!archived)} className="mt-1" />
      {archived ? item("Exports lose notes", { line: { icon: <Small name="repo" />, text: "acme-app" }, time: rowTime(at(3, 9), NOW) }) : null}
    </Panel>
  );
}

function Cards() {
  const item = useItems("Send the exports email?");
  return (
    <Panel>
      <PanelHeading>Waiting for you</PanelHeading>
      {item("Send the exports email?", {
        face: <OtterFace size={20} label="Otterflo" />,
        line: { text: "Otterflo · Exports email" },
        time: rowTime(at(28, 8, 51), NOW),
        endIcon: <Small name="boat" />,
      })}
      {item("Remove the old export?", {
        face: <OtterFace size={20} label="Otterflo" />,
        line: { text: "Otterflo · acme-app" },
        time: rowTime(at(28, 7, 50), NOW),
        endIcon: <Small name="rocket" />,
        unread: true,
      })}
      <PanelHeading note="See all">Done</PanelHeading>
      {item("Tell Kestrel it’s fixed?", {
        face: <Face name="Riley Moore" size={20} />,
        line: { text: "Riley Moore", tags: <Tag tone="green" size="row">Sent</Tag> },
        time: rowTime(at(25, 10), NOW),
        endIcon: <Small name="boat" />,
      })}
      <PanelHeading note="Last run">On</PanelHeading>
      {item("Weekly bug digest, first line only", { line: { icon: Clock01Icon, text: "Mondays, 8:38 AM" }, time: "8:41 AM", endIcon: <Small name="rocket" /> })}
      {item("Failed payments", { line: { icon: FlashIcon, text: "When a payment fails" }, muted: true, endIcon: <Small name="target" /> })}
    </Panel>
  );
}

const ITEM_STATES: readonly ({ title: string; "data-preview"?: string } & Item)[] = [
  { title: "At rest" },
  { title: "Pointer or keyboard on it", "data-preview": "hover" },
  { title: "Pressed", "data-preview": "pressed" },
  { title: "Selected", selected: true },
  { title: "Selected, keyboard on it", selected: true, "data-preview": "hover" },
  { title: "Something dragged over it", dropTarget: true },
  { title: "Off", disabled: true },
  { title: "Its second line still loads", line: {}, endIcon: undefined },
  { title: "One line, and new", line: undefined, endIcon: undefined, unread: true },
];

/** The first thing in a new team folder. */
function EmptyFolder({ over }: { over?: boolean }) {
  const [files, setFiles] = React.useState<readonly string[]>([]);
  const team = teamOf("General");
  return (
    <Panel>
      <TeamBox vars={team.vars}>
        <TeamBoxHead icon={team.icon} name="General" open onToggle={() => {}} />
        <DropRow label={files.length > 0 ? files.join(", ") : "Drop files here"} onFiles={(added) => setFiles(added.map(({ name }) => name))} {...(over ? { "data-over": "" } : null)} />
      </TeamBox>
    </Panel>
  );
}

export function PanelItemsBoard() {
  const [open, setOpen] = React.useState(false);
  return (
    <BoardBody>
      <Group title="Things with two lines" note="PanelItem: a chat, a card in the Inbox, a routine. FoldRow opens what is out of the way.">
        <div className="flex flex-wrap items-start gap-6">
          <Chats />
          <Cards />
        </div>
      </Group>
      <Group title="Every state" note="The menu comes where the time was. While the second line loads its room is kept.">
        <div className="flex flex-wrap items-start gap-6">
          <Panel className="gap-1">
            {ITEM_STATES.map(({ title, ...props }) => (
              <PanelItem
                key={title}
                title={title}
                time="8:12 AM"
                line={{ icon: <Small name="repo" />, text: "acme-app", tags: lines(64, 21) }}
                endIcon={<Small name="rocket" />}
                render={<Place />}
                menu={props.disabled ? undefined : <RowMenu name={title} />}
                {...props}
              />
            ))}
          </Panel>
          <Panel className="gap-1">
            <FoldRow label="Backlog" count={6} open={open} onToggle={() => setOpen(!open)} />
            <FoldRow label="Open" count={14} open onToggle={() => {}} />
            <FoldRow label="Details" open={false} onToggle={() => {}} data-preview="hover" />
            <FoldRow label="A card dragged over it" count={6} open={false} onToggle={() => {}} dropTarget />
          </Panel>
        </div>
      </Group>
      <Group title="Narrow" note="Under 260 a tag with an icon keeps only its icon, under 230 the time goes, under 210 the words of the second line.">
        <div className="flex flex-wrap items-start gap-6">
          {[320, 259, 229, 200].map((width) => (
            <Specimen key={width} label={`${width}`}>
              <Chats width={width} />
            </Specimen>
          ))}
        </div>
      </Group>
      <Group title="An empty team folder" note="DropRow. Drop files on it, or click it to choose them.">
        <div className="flex flex-wrap items-start gap-6">
          <EmptyFolder />
          <Specimen label="With files over it">
            <EmptyFolder over />
          </Specimen>
        </div>
      </Group>
    </BoardBody>
  );
}
