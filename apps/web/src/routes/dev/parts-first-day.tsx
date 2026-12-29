import * as React from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Face } from "@otterflo/ui/components/face";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { SetupRow } from "@otterflo/ui/components/setup-row";
import { StartCard } from "@otterflo/ui/components/start-card";
import { ToolTile } from "@otterflo/ui/components/tool-tile";
import { ComputerIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { BoardBody, Group, Specimen } from "./gallery-kit";
import { Page } from "./parts-boards";
import { Place } from "./parts-story";

/* ---------- What would come out, small ---------- */

const Bar = ({ className }: { className?: string }) => <div className={cn("h-[3px] rounded-[2px]", className)} />;

/** A page with a title and three steps. */
function PageDrawing() {
  return (
    <div className="flex flex-col gap-[9px] pt-[13px] pl-[17px]">
      <div className="text-[12px] leading-4 font-semibold">Import your customers</div>
      <div className="flex gap-[9px]">
        {["Pick your file", "Match columns", "Check and import"].map((step, index) => (
          <div key={step} className="flex w-[72px] flex-col gap-1.5">
            <div className="flex h-[54px] flex-col items-center justify-center gap-1.5 rounded-[7px] bg-tint">
              <Bar className="w-9 bg-card" />
              <Bar className="w-9 bg-card" />
              <Bar className={cn("bg-primary", index === 1 ? "w-9" : "w-5")} />
            </div>
            <div className="text-[7.5px] leading-[10px] font-medium whitespace-nowrap">{`${index + 1}  ${step}`}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A one-page design, on a ground of its own. */
function DesignDrawing() {
  return (
    <div className="flex h-full justify-center bg-tint pt-3.5">
      <div className="flex w-[150px] flex-col overflow-hidden rounded-t-[7px] bg-card">
        <div className="flex flex-col gap-1.5 bg-primary px-3 pt-[9px] pb-[11px] text-primary-foreground">
          <div className="text-[8px] leading-[10px] font-bold">Acme</div>
          <div className="text-[12px] leading-[15px] font-bold">
            All your customers
            <br />
            in one place
          </div>
        </div>
        <div className="flex flex-col gap-[7px] px-3 pt-2.5">
          {["w-[46px]", "w-[60px]", "w-[38px]"].map((width) => (
            <div key={width} className="flex items-center gap-1.5">
              <div className="size-[9px] rounded-full bg-tint" />
              <Bar className={cn("bg-face", width)} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A sheet: a week in each row. */
function SheetDrawing() {
  return (
    <div className="text-[8.5px] leading-3 text-muted-foreground">
      {["When", "Week 1", "Week 2", "Week 3", "Week 4"].map((week, index) => (
        <div key={week} className={cn("flex items-stretch border-b border-border", index === 0 ? "h-6 bg-muted font-semibold text-foreground" : "h-[26px]")}>
          <div className="flex w-[62px] items-center border-r border-border pl-3.5">{week}</div>
          <div className="flex items-center pl-[11px]">{index === 0 ? "Post" : <Bar className="w-28 bg-face" />}</div>
        </div>
      ))}
    </div>
  );
}

const FIRST = [
  { title: "Write a help article", why: "For your help center", icon: <ColorIcon name="doc" />, picture: <PageDrawing /> },
  { title: "Draw a one-page pitch", why: "With your logo and colors", icon: <ColorIcon name="designs" />, picture: <DesignDrawing /> },
  { title: "Plan a month of posts", why: "From your blog", icon: <ColorIcon name="sheets" />, picture: <SheetDrawing /> },
];

function FirstAsks({ className }: { className?: string }) {
  const [chosen, setChosen] = React.useState(0);
  return (
    <div className={cn("grid gap-[18px]", className)}>
      {FIRST.map((first, index) => (
        <StartCard key={first.title} {...first} chosen={index === chosen} onChoose={() => setChosen(index)} />
      ))}
    </div>
  );
}

/* ---------- What is left to finish ---------- */

const link = <Place />;

const logo = (tool: string) => <ToolTile tool={tool} size={20} label="" />;

function ToFinish() {
  return (
    <div>
      <SetupRow
        done={false}
        title="Connect the tools you use"
        render={link}
        end={["github", "google-drive", "postgres"].map((tool) => (
          <Place key={tool} aria-label={{ github: "GitHub", "google-drive": "Google Drive" }[tool] ?? "Postgres"}>
            {logo(tool)}
          </Place>
        ))}
      />
      <SetupRow
        done
        title="Invite your team"
        onClick={() => {}}
        end={
          <div className="flex gap-1">
            {["Jordan Hayes", "Riley Moore", "Casey Reed", "Quinn Foster", "Avery Cole"].map((name) => (
              <Face key={name} name={name} size={22} />
            ))}
          </div>
        }
      />
      <SetupRow
        done={false}
        title="Bring in your files"
        onClick={() => {}}
        end={
          <span className="flex size-5 items-center justify-center rounded-[5px] bg-chip text-chip-foreground">
            <HugeiconsIcon icon={ComputerIcon} size={12} strokeWidth={2} aria-hidden />
          </span>
        }
      />
    </div>
  );
}

/** A new company's first morning. */
export function FirstDayBoard() {
  return (
    <BoardBody>
      <Group
        title="First things to ask for"
        note="StartCard: a picture of what would come out, what it is and why. The chosen one has the main color round its picture, and its words are in the message box. Nothing is sent. Another card takes its place."
      >
        <Page width={904} className="px-8 py-5">
          <SectionTitle className="mb-1.5 px-1">Start with one of these</SectionTitle>
          <FirstAsks className="grid-cols-3" />
        </Page>
        <div className="flex flex-wrap items-start gap-6">
          <Specimen label="Narrow" className="w-80">
            <StartCard {...FIRST[0]!} title="Write down how we work, as a page the whole team can read" chosen onChoose={() => {}} />
          </Specimen>
          <Specimen label="Hover, focus" className="w-[268px]">
            <StartCard {...FIRST[1]!} data-preview="hover" onChoose={() => {}} />
          </Specimen>
          <Specimen label="No reason, no icon" className="w-[268px]">
            <StartCard picture={<SheetDrawing />} title="Plan next week as tasks" onChoose={() => {}} />
          </Specimen>
        </div>
      </Group>
      <Group
        title="What is left to finish"
        note="SetupRow: a circle, what to do, and what helps to picture it. The row leads to where it is done, and a logo in it to its own page. Done, it is quiet and still leads there."
      >
        <Page width={904} className="px-8 py-5">
          <SectionTitle className="px-1">Finish setting up</SectionTitle>
          <ToFinish />
        </Page>
        <Specimen label="Narrow">
          <Page width={320} className="px-4 py-2">
            <ToFinish />
            <SetupRow done={false} title="Write our company page from acme.example" data-preview="hover" onClick={() => {}} />
          </Page>
        </Specimen>
      </Group>
    </BoardBody>
  );
}
