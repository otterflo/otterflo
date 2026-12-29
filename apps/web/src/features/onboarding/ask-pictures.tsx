import type { CSSProperties, ReactNode } from "react";
import { lightDark } from "@otterflo/ui/lib/color-pair";
import { cn } from "@otterflo/ui/lib/utils";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { teamLook, teamVars } from "@/features/icons/team-look";
import type { Team } from "@/lib/api/types";
import { BrandAvatar, lostOnPage, textOn } from "./brand";
import type { AskKind } from "./first-asks";

/*
 * What would come out of a first thing to ask for, small: a drawing for each kind, 128 high and as wide
 * as its card. Nobody has written any of it yet, so lines stand for the words. Only the company's own
 * name, logo and colors are real, and the team folders.
 */

/** Whose name, logo and colors are on the drawings. */
export interface AskBrand {
  name: string;
  logoUrl: string | null;
  /** The main one first. */
  colors: readonly string[];
}

export function AskPicture({ kind, brand, teams }: { kind: AskKind; brand: AskBrand; teams: readonly Team[] }) {
  return (
    <div className="h-full bg-card forced-color-adjust-none" style={inColor(brand.colors[0])}>
      {pictureOf(kind, brand, teams)}
    </div>
  );
}

function pictureOf(kind: AskKind, brand: AskBrand, teams: readonly Team[]): ReactNode {
  switch (kind) {
    case "page":
      return <PagePicture />;
    case "design":
      return <DesignPicture brand={brand} />;
    case "sheet":
      return <SheetPicture />;
    case "tasks":
      return <TasksPicture />;
    case "folders":
      return <FoldersPicture teams={teams} />;
  }
}

/** The company's main color with its pale grounds, or the app's own where there is none that can be seen by day and at night. */
function inColor(color: string | undefined): CSSProperties {
  const { day, night } = color ? lostOnPage(color) : { day: true, night: true };
  const own = color && !day && !night ? color : null;
  const main = own ?? "var(--primary)";
  const pale = (share: number, ground: "card" | "sidebar") => `color-mix(in srgb, ${main} ${share}%, var(--${ground}))`;
  return {
    "--ask": main,
    // For small fields on the card. The app's own color is a light one at night, so less of it does.
    "--ask-pale": lightDark([pale(10, "card"), pale(own ? 29 : 12, "card")]),
    // For a whole card's ground. At night that is as dark as the page, which `--background` isn't inside a card.
    "--ask-ground": lightDark([pale(10, "card"), pale(12, "sidebar")]),
  } as CSSProperties;
}

/** What is drawn stands on white paper, at night too. */
const PAPER = { ground: "#FFFFFF", line: "#CDD1DA", faint: "#E6E8EE" };

/** Words nobody has written yet. */
const Line = ({ className, style }: { className?: string; style?: CSSProperties }) => <div className={cn("h-[3px] shrink-0 rounded-[2px]", className)} style={style} />;

/** A page with a title and three steps, each with a picture: two in a card that is too narrow for them. */
function PagePicture() {
  return (
    <div className="@container flex flex-col gap-[13px] px-[17px] pt-[17px]">
      <Line className="h-2 w-[126px] rounded-[4px] bg-foreground/75" />
      <div className="flex gap-[9px]">
        <Step>
          <div className="flex h-8 w-[25px] flex-col justify-center gap-[3px] rounded-[4px] px-[5px]" style={{ backgroundColor: PAPER.ground }}>
            <Line className="bg-(--ask)" />
            <Line style={{ backgroundColor: PAPER.line }} />
            <Line style={{ backgroundColor: PAPER.line }} />
            <Line className="w-[9px]" style={{ backgroundColor: PAPER.line }} />
          </div>
        </Step>
        <Step>
          <div className="flex items-center gap-1.5">
            <Rows className="h-[7px] w-5 bg-(--paper)" />
            <Rows className="my-[2.5px] h-0.5 w-1.5 bg-(--ask) opacity-40" />
            <Rows className="h-[7px] w-5 bg-(--ask)" />
          </div>
        </Step>
        <Step className="@max-[210px]:hidden">
          <div className="flex flex-col items-center gap-1.5">
            <div className="flex flex-col gap-[3px]">
              <Line className="w-[38px] bg-(--ask) opacity-40" />
              <Line className="w-[38px] bg-(--ask) opacity-40" />
            </div>
            <Line className="h-[15px] w-[38px] rounded-[4px] bg-(--ask)" />
          </div>
        </Step>
      </div>
    </div>
  );
}

const Rows = ({ className }: { className: string }) => (
  <div className="flex flex-col gap-1" style={{ "--paper": PAPER.ground } as CSSProperties}>
    <Line className={className} />
    <Line className={className} />
    <Line className={className} />
  </div>
);

function Step({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col gap-2", className)}>
      <div className="flex h-[54px] items-center justify-center overflow-hidden rounded-[7px] bg-(--ask-pale)">{children}</div>
      <Line className="w-2/3 bg-line-raised" />
    </div>
  );
}

/** One page with the company's own name, logo and colors on it. */
function DesignPicture({ brand }: { brand: AskBrand }) {
  const [main, ...others] = brand.colors;
  const top: CSSProperties = main ? { backgroundColor: main, color: textOn(main) } : {};
  return (
    <div className="flex h-full justify-center bg-(--ask-ground) pt-3.5">
      <div className="flex w-[150px] shrink-0 flex-col overflow-hidden rounded-t-[7px]" style={{ backgroundColor: PAPER.ground }}>
        <div className={cn("flex flex-col gap-2 px-3 pt-[9px] pb-3", !main && "bg-primary text-primary-foreground")} style={top}>
          <div className="flex min-w-0 items-center gap-1.5 text-[8px] leading-[14px] font-bold">
            {brand.logoUrl ? <BrandAvatar name={brand.name} logoUrl={brand.logoUrl} accent={main} size={14} /> : null}
            <span dir="auto" className="truncate">
              {brand.name}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <Line className="h-[7px] w-[108px] rounded-[4px] bg-current" />
            <Line className="h-[7px] w-[74px] rounded-[4px] bg-current" />
          </div>
        </div>
        <div className="flex flex-col gap-[7px] px-3 pt-2.5">
          {[46, 60, 38].map((width, row) => (
            <div key={width} className="flex items-center gap-1.5">
              <div className="size-[9px] shrink-0 rounded-full" style={{ backgroundColor: others[row % Math.max(1, others.length)] ?? main ?? PAPER.line }} />
              <Line style={{ width, backgroundColor: PAPER.line }} />
              <Line className="ml-auto w-4" style={{ backgroundColor: PAPER.faint }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A sheet with a week in each row. */
function SheetPicture() {
  return (
    <div className="text-[8.5px] leading-3 text-muted-foreground">
      {["Week", "Week 1", "Week 2", "Week 3", "Week 4"].map((week, row) => (
        <div key={week} className={cn("flex border-b border-border", row === 0 ? "h-6 bg-muted font-semibold text-foreground" : "h-[26px]")}>
          <div className="flex w-[62px] shrink-0 items-center border-r border-border pl-3.5">{week}</div>
          <div className="flex min-w-0 items-center pl-[11px]">{row === 0 ? "Post" : <Line className="bg-line-raised" style={{ width: [0, 128, 104, 142, 116][row] }} />}</div>
        </div>
      ))}
    </div>
  );
}

/** Three tasks to do. */
function TasksPicture() {
  return (
    <div className="flex h-full flex-col justify-center gap-2 bg-(--ask-ground) px-[17px]">
      {[118, 86, 104].map((width) => (
        <div key={width} className="flex h-[27px] items-center gap-2 rounded-[7px] bg-card px-2.5">
          <div className="size-[11px] shrink-0 rounded-full border-[1.5px] border-line-number" />
          <Line className="bg-line-raised" style={{ width }} />
          <Line className="ml-auto h-[9px] w-6 rounded-[3px] bg-(--ask) opacity-30" />
        </div>
      ))}
    </div>
  );
}

/** The team folders this person is in, each in its color. */
function FoldersPicture({ teams }: { teams: readonly Team[] }) {
  return (
    <div className="flex h-full flex-col justify-center gap-1 px-[17px]">
      {teams
        .filter((team) => team.isGeneral || team.isMember)
        .slice(0, 4)
        .map((team) => (
          <div key={team.id} style={teamVars(teamLook(team))} className="flex h-6 shrink-0 items-center gap-1.5 rounded-[7px] bg-(--team-box) px-2 text-[10.5px] leading-4 font-medium text-foreground">
            <TeamFolderSquare team={team} size={14} />
            <span dir="auto" className="truncate">
              {team.name}
            </span>
          </div>
        ))}
    </div>
  );
}
