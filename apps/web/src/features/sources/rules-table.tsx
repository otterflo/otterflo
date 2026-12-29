import { Fragment, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import type { Audience, Level, Mask } from "./api";
import { AudienceSquares, LevelControl, LevelLegend, MaskMenu } from "./rule-controls";
import { restName, type RuleLine } from "./rules";

export interface RuleGroup {
  key: string;
  /** The table they are in, where the list has more than one. */
  heading?: ReactNode;
  lines: readonly RuleLine[];
}

/** What a column's name keeps at least. */
const NAME = 120;
/** What a level needs without its word. */
const CELL = 106;

/** The width a table of rules needs at least, by how many audiences there are. */
export const rulesWidth = (audiences: number) => NAME + (audiences + 1) * CELL;

/*
 * What there is room for, by how many audiences there are: from which width on every level has its word
 * beside it, and a column its type beside what else is said of it. With six and more never.
 */
const WORDS = [
  "@min-[360px]/rules:[--cell:150px] @min-[360px]/rules:[--words:inline] @min-[360px]/rules:[--signs:none]",
  "@min-[510px]/rules:[--cell:150px] @min-[510px]/rules:[--words:inline] @min-[510px]/rules:[--signs:none]",
  "@min-[660px]/rules:[--cell:150px] @min-[660px]/rules:[--words:inline] @min-[660px]/rules:[--signs:none]",
  "@min-[810px]/rules:[--cell:150px] @min-[810px]/rules:[--words:inline] @min-[810px]/rules:[--signs:none]",
  "@min-[960px]/rules:[--cell:150px] @min-[960px]/rules:[--words:inline] @min-[960px]/rules:[--signs:none]",
  "@min-[1110px]/rules:[--cell:150px] @min-[1110px]/rules:[--words:inline] @min-[1110px]/rules:[--signs:none]",
];
const TYPES = [
  "@min-[330px]/rules:[--types:inline]",
  "@min-[436px]/rules:[--types:inline]",
  "@min-[542px]/rules:[--types:inline]",
  "@min-[648px]/rules:[--types:inline]",
  "@min-[754px]/rules:[--types:inline]",
  "@min-[860px]/rules:[--types:inline]",
];
/** Under `rulesWidth` it scrolls sideways. Over it the page is the only thing that scrolls, and the audiences' names stay at its top. */
const SIDEWAYS = [
  "@max-[226px]/rules:overflow-x-auto",
  "@max-[332px]/rules:overflow-x-auto",
  "@max-[438px]/rules:overflow-x-auto",
  "@max-[544px]/rules:overflow-x-auto",
  "@max-[650px]/rules:overflow-x-auto",
  "@max-[756px]/rules:overflow-x-auto",
];

const LINE = "border-b border-line-subtle";

/**
 * Who sees what of each column: a line for every column, and beside it a level for each audience and for
 * everyone else. The names stay while it scrolls, both ways. Masking, the search for columns and the
 * recommended rules all draw this one.
 */
export function RulesTable({
  label,
  groups,
  audiences,
  teams,
  countOf,
  menuOf,
  onLevel,
  onMask,
  height,
}: {
  label: string;
  groups: readonly RuleGroup[];
  audiences: readonly Audience[];
  teams: readonly Team[];
  /** One quiet fact under an audience's name: how many people get its view. `null` is everyone else. */
  countOf?: (audience: Audience | null) => string;
  /** What can be done with a whole column of the table, as menu items. */
  menuOf?: (audience: Audience | null) => ReactNode;
  onLevel: (line: RuleLine, audienceId: string | null, level: Level) => void;
  onMask: (line: RuleLine, mask: Mask) => void;
  /** In a dialog, how high it may get before it scrolls. On a page it is as long as it is. */
  height?: number;
}) {
  const everyone = [...audiences, null];
  const count = audiences.length;
  return (
    <div className={cn("@container/rules min-w-0", height && "overflow-auto overscroll-x-contain")} style={{ maxHeight: height }}>
      <div className={cn("overscroll-x-contain [--cell:106px] [--signs:block] [--types:none] [--words:none]", WORDS[count], TYPES[count], !height && (SIDEWAYS[count] ?? "overflow-x-auto"))}>
        <table aria-label={label} className="w-full table-fixed border-separate border-spacing-0 text-left text-sm" style={{ minWidth: `calc(${NAME}px + ${everyone.length} * var(--cell))` }}>
          <colgroup>
            <col />
            <col span={everyone.length} className="w-(--cell)" />
          </colgroup>
          <thead className="sticky top-0 z-20">
            <tr>
              <th scope="col" className="sticky left-0 z-10 border-b border-border bg-muted pr-3 pl-4 text-xs font-medium text-muted-foreground">
                Column
              </th>
              {everyone.map((audience) => (
                <Head key={audience?.id ?? "everyone"} name={audience?.name ?? restName(audiences)} audience={audience} teams={teams} count={countOf?.(audience)} menu={menuOf?.(audience)} />
              ))}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.key}>
              {group.heading ? (
                <tr>
                  <th scope="rowgroup" colSpan={everyone.length + 1} className={cn(LINE, "h-9 bg-background pr-3 pl-4 text-xs font-medium text-foreground")}>
                    {group.heading}
                  </th>
                </tr>
              ) : null}
              {group.lines.map((line) => (
                <Line key={line.column} line={line} audiences={audiences} onLevel={onLevel} onMask={onMask} />
              ))}
            </tbody>
          ))}
        </table>
        <div className="sticky left-0 w-fit px-4 py-2.5 [display:var(--signs)]">
          <LevelLegend />
        </div>
      </div>
    </div>
  );
}

function Head({ name, audience, teams, count, menu }: { name: string; audience: Audience | null; teams: readonly Team[]; count?: string; menu?: ReactNode }) {
  const words = (
    <>
      <span className="flex w-full min-w-0 items-center gap-1.5">
        {audience ? <AudienceSquares audience={audience} teams={teams} /> : null}
        <span {...CUT} className="min-w-0 truncate text-xs font-medium text-foreground">
          {name}
        </span>
      </span>
      <span className="flex w-full min-w-0 items-center gap-1 text-[12px] leading-4 text-muted-foreground">
        {count ? (
          <span {...CUT} className="min-w-0 truncate">
            {count}
          </span>
        ) : null}
        {menu ? <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" /> : null}
      </span>
    </>
  );
  const box = "flex w-full min-w-0 flex-col items-start px-1.5 py-1";
  return (
    <th scope="col" className="border-b border-border bg-muted px-0.5 py-1 font-normal">
      {menu ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" onPointerEnter={showCutText} className={cn(box, "rounded-md text-left outline-none hover:bg-accent focus-visible:bg-accent aria-expanded:bg-accent")} />}>{words}</DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span onPointerEnter={showCutText} className={box}>
          {words}
        </span>
      )}
    </th>
  );
}

function Line({ line, audiences, onLevel, onMask }: { line: RuleLine; audiences: readonly Audience[]; onLevel: (line: RuleLine, audienceId: string | null, level: Level) => void; onMask: (line: RuleLine, mask: Mask) => void }) {
  const { changes, onReset } = line;
  const maskable = line.masks ?? Object.values(line.audiences).includes("masked");
  const more = [
    line.unset ? (
      <span key="unset" title="Hidden from everyone until you set it" className="shrink-0">
        No rule yet
      </span>
    ) : null,
    maskable ? <MaskMenu key="mask" column={line.column} mask={line.mask} changed={changes?.mask !== undefined} onPick={(mask) => onMask(line, mask)} /> : null,
    onReset ? (
      <button key="undo" type="button" aria-label={`Undo the change to ${line.column}`} onClick={onReset} className="shrink-0 rounded-sm text-link outline-none hover:underline focus-visible:underline">
        Undo
      </button>
    ) : null,
  ].filter((part) => part !== null);
  // Without room for all of it, the type goes first: what was set, and what isn't yet, is why someone is here.
  const roomy = more.length && !line.note ? "[display:var(--types)]" : undefined;
  return (
    <tr>
      <th scope="row" onPointerEnter={showCutText} className={cn(LINE, "sticky left-0 z-1 h-12 bg-background py-1 pr-3 pl-4 font-normal")}>
        <span {...CUT} className="block truncate text-foreground">
          {line.column}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
          <span {...CUT} className={cn("min-w-0 truncate", roomy)}>
            {line.note ?? line.type}
          </span>
          {more.map((part, index) => (
            <Fragment key={part.key}>
              <span aria-hidden className={cn("shrink-0", index === 0 && roomy)}>
                ·
              </span>
              {part}
            </Fragment>
          ))}
        </span>
      </th>
      {audiences.map((audience) => (
        <td key={audience.id} className={cn(LINE, "pl-2")}>
          <LevelControl
            label={`${line.column} for ${audience.name}`}
            value={line.audiences[audience.id] ?? "hidden"}
            changed={changes?.audiences?.[audience.id] !== undefined}
            onChange={(level) => onLevel(line, audience.id, level)}
          />
        </td>
      ))}
      <td className={cn(LINE, "pl-2")}>
        <LevelControl label={`${line.column} for ${restName(audiences).toLowerCase()}`} value={line.default} levels={["visible", "hidden"]} changed={changes?.default !== undefined} onChange={(level) => onLevel(line, null, level)} />
      </td>
    </tr>
  );
}
