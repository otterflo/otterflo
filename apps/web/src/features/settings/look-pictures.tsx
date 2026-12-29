import type { ReactNode } from "react";
import { COLOR_ICONS } from "@otterflo/ui/lib/color-icons";
import { paint, type ColorPair } from "@otterflo/ui/lib/color-pair";
import { seaDots } from "@otterflo/ui/lib/halftone-sea";
import { cn } from "@otterflo/ui/lib/utils";
import { ownTeamLook } from "@/features/icons/team-look";

/*
 * The little screens on Settings › Look: Home in light and in dark, and what "More detail" adds to
 * Home and to Code, in color on a page that is gray everywhere else. They are made of bars and
 * boxes, a fifth of the real size.
 *
 * A screen is painted with the app's own tokens, so it is light or dark by the `.light` or `.dark`
 * around it, whatever the page is. It says nothing the words beside it don't say too, so screen
 * readers pass it by.
 */

/** A class that fills with a token, or a thing's own color in light and in dark. */
type Paint = string | ColorPair;

interface Paints {
  page: Paint;
  side: Paint;
  line: Paint;
  /** Titles, then the names of things, quiet words, and what is only there. */
  ink: Paint;
  name: Paint;
  text: Paint;
  faint: Paint;
  /** What a line runs around: a box, a field. */
  box: string;
  /** A quiet fill, and that of a selected row. */
  soft: Paint;
  link: Paint;
  me: Paint;
  send: Paint;
  blue: Paint;
  green: Paint;
  /** A design: the ground behind it, its paper, a title, a picture and a button on it. */
  design: readonly [ground: Paint, paper: Paint, title: Paint, picture: Paint, button: Paint];
  /** The icons in the left menu, from the top. */
  menu: readonly Paint[];
  teams: readonly { box: Paint; icon: Paint }[];
}

const TEAMS = [
  { isGeneral: true, color: "indigo" },
  { icon: "chart", color: "red" },
  { icon: "support", color: "indigo" },
  { icon: "code", color: "violet" },
  { icon: "megaphone", color: "magenta" },
] as const;

/** The screen as it is. */
const FULL: Paints = {
  page: "fill-background",
  side: "fill-muted",
  line: "fill-line-raised",
  ink: "fill-foreground/85",
  name: "fill-line-number",
  text: "fill-muted-foreground/60",
  faint: "fill-switch-off",
  box: "fill-card stroke-switch-off",
  soft: "fill-face",
  link: "fill-link",
  me: "fill-primary",
  send: "fill-send",
  blue: "fill-action",
  green: "fill-success/70",
  // The design is the same in both: its paper stays white.
  design: [["#E1D8F8", "#3F3A52"], ["#FFFFFF", "#FFFFFF"], ["#1D1633", "#1D1633"], ["#F1EDFB", "#F1EDFB"], ["#6D48D6", "#6D48D6"]],
  // Each icon in the left menu, in the stronger of its colors.
  menu: [
    ["#1F5FE0", "#3A72E4"],
    ["#CF3F66", "#D55678"],
    ["#0C86A0", "#2995AB"],
    ["#278550", "#419465"],
    ["#7443D4", "#855AD9"],
    ["#39404D", "#8A8C9B"],
    ["#D45F14", "#D97230"],
    ["#6D48D6", "#7E5CDB"],
    ["#AD7700", "#BB8C26"],
  ],
  // At this size a box's own faint color doesn't show, so a team's folders take its selected row's.
  teams: TEAMS.map((team) => {
    const look = ownTeamLook(team);
    return { box: look.selected, icon: COLOR_ICONS[look.icon].colors[0]! };
  }),
};

const GRAY = "fill-meter-track";
const PALE = "fill-subtle";

/** The same screen in grays, for everything a switch leaves as it is. */
const QUIET: Paints = {
  page: "fill-background",
  side: "fill-muted/60",
  line: "fill-line-subtle",
  ink: "fill-switch-off",
  name: GRAY,
  text: GRAY,
  faint: "fill-border",
  box: "fill-background stroke-line-raised",
  soft: PALE,
  link: GRAY,
  me: GRAY,
  send: GRAY,
  blue: GRAY,
  green: GRAY,
  design: [PALE, "fill-background", GRAY, PALE, GRAY],
  menu: Array<Paint>(9).fill(GRAY),
  teams: TEAMS.map(() => ({ box: PALE, icon: GRAY })),
};

const filled = (color: Paint) => (typeof color === "string" ? { className: color } : paint({ fill: color }));

/** A line of text, and with more height a tag, a picture, a dot. */
function Bar({ x, y, w, h = 2, r = h / 2, in: color }: { x: number; y: number; w: number; h?: number; r?: number; in: Paint }) {
  return <rect x={x} y={y} width={w} height={h} rx={r} {...filled(color)} />;
}

function Dot({ x, y, r, in: color }: { x: number; y: number; r: number; in: Paint }) {
  return <circle cx={x} cy={y} r={r} {...filled(color)} />;
}

function Box({ x, y, w, h, r, in: classes }: { x: number; y: number; w: number; h: number; r: number; in: string }) {
  return <rect x={x} y={y} width={w} height={h} rx={r} strokeWidth={0.8} className={classes} />;
}

/** The left menu with the row at `marked` open, the ground of the side panel, and the page. */
function Screen({ paints: p, marked = 11.6, children }: { paints: Paints; marked?: number; children: ReactNode }) {
  return (
    <svg viewBox="0 0 288 180" aria-hidden className="block w-full">
      <rect width="288" height="180" {...filled(p.page)} />
      <rect width="68" height="180" {...filled(p.side)} />
      <Bar x={13.6} y={0} w={0.6} h={180} r={0} in={p.line} />
      <Bar x={67.6} y={0} w={0.6} h={180} r={0} in={p.line} />
      <Bar x={1.2} y={marked} w={11.6} h={12} r={2} in={p.soft} />
      {[16, 30, 44, 58, 72, 86].map((y, index) => (
        <Bar key={y} x={4.4} y={y - 2.6} w={5.2} h={5.2} r={1.5} in={p.menu[index]!} />
      ))}
      {/* Apps: four small squares. */}
      {([[4.4, 97.4, 3], [7.2, 97.4, 6], [4.4, 100.2, 0], [7.2, 100.2, 4]] as const).map(([x, y, index]) => (
        <Bar key={index} x={x} y={y} w={2.4} h={2.4} r={0.8} in={p.menu[index]!} />
      ))}
      {[133.6, 147.6, 161.6].map((y, index) => (
        <Dot key={y} x={7} y={y} r={2.6} in={p.menu[6 + index]!} />
      ))}
      {children}
    </svg>
  );
}

function Folder({ paints: p, index, y, h = 6.8 }: { paints: Paints; index: number; y: number; h?: number }) {
  const team = p.teams[index]!;
  return (
    <>
      <Bar x={16} y={y} w={50} h={h} r={2.2} in={team.box} />
      <Bar x={21} y={y + 1.9} w={3} h={3} r={0.9} in={team.icon} />
      <Bar x={26} y={y + 2.4} w={[13, 10, 24, 19, 16][index]!} in={p.name} />
    </>
  );
}

/** Home's side panel: the chats, then the team folders, the fourth one open. */
function HomeSide({ paints: p }: { paints: Paints }) {
  const chats = [[24, p.green], [27, p.green], [32, p.blue], [25, p.green]] as const;
  const files = [[14, p.text], [19, p.text], [12, p.blue], [18, p.blue], [8, p.green]] as const;
  return (
    <>
      <Bar x={22.4} y={3.8} w={9} h={2.2} in={p.ink} />
      <Bar x={25} y={11.4} w={6} in={p.link} />
      <Bar x={17} y={19.6} w={7} h={1.6} in={p.text} />
      {chats.map(([w, tag], index) => (
        <g key={w} transform={`translate(0 ${26 + index * 9.6})`}>
          <Bar x={21} y={0} w={w} in={p.name} />
          <Bar x={60} y={0.3} w={4.6} h={1.4} in={p.faint} />
          <Bar x={21} y={3.8} w={12} h={1.5} in={p.faint} />
          <Bar x={35} y={3.4} w={5} h={2.4} r={0.8} in={tag} />
        </g>
      ))}
      <Bar x={17} y={66.6} w={14} h={1.6} in={p.text} />
      <Folder paints={p} index={0} y={70.4} />
      <Folder paints={p} index={1} y={78} />
      <Folder paints={p} index={2} y={85.6} />
      <Folder paints={p} index={3} y={93.2} h={34.8} />
      {files.map(([w, icon], index) => (
        <g key={w} transform={`translate(0 ${101 + index * 5.5})`}>
          <Bar x={24} y={0} w={2.8} h={2.8} r={0.8} in={icon} />
          <Bar x={29} y={0.5} w={w} h={1.8} in={p.text} />
        </g>
      ))}
      <Folder paints={p} index={4} y={128.8} />
    </>
  );
}

/** The greeting and the box to ask in. */
function Greeting({ paints: p }: { paints: Paints }) {
  return (
    <>
      <Bar x={95} y={15} w={50} h={5.4} r={1.8} in={p.ink} />
      <Box x={94} y={26} w={168} h={24} r={3.4} in={p.box} />
      <Bar x={98} y={31} w={46} h={2.2} in={p.faint} />
      <Dot x={99.6} y={44} r={2.6} in={p.soft} />
      <Bar x={105} y={42.4} w={3.4} h={3.2} r={0.9} in={p.blue} />
      <Bar x={110} y={43} w={13} in={p.faint} />
      <Bar x={210} y={41} w={22} h={6} in={p.soft} />
      <Dot x={256.4} y={44} r={3.2} in={p.send} />
    </>
  );
}

/** "Jump back in": a page, a table, another page and a design, each over its name. */
function Recent({ paints: p }: { paints: Paints }) {
  const [ground, paper, title, picture, button] = p.design;
  return (
    <>
      <Bar x={95} y={56.6} w={21} h={2.6} in={p.ink} />
      {[94.4, 137.2, 180].map((x) => (
        <Box key={x} x={x} y={62.4} w={38.8} h={20.8} r={2.4} in={p.box} />
      ))}
      {[97.4, 183].map((x) => (
        <g key={x}>
          <Bar x={x} y={66} w={10} in={p.ink} />
          <Bar x={x} y={70.6} w={29} h={1.4} in={p.faint} />
          <Bar x={x} y={73.6} w={24} h={1.4} in={p.faint} />
          <Bar x={x} y={76.6} w={18} h={1.4} in={p.faint} />
        </g>
      ))}
      <Bar x={137.6} y={62.8} w={38} h={3.6} r={0} in={p.soft} />
      {[69, 72.6, 76.2, 79.8].map((y) => (
        <g key={y}>
          <Bar x={139} y={y} w={18} h={1.3} in={p.faint} />
          <Bar x={164} y={y} w={8} h={1.3} in={p.faint} />
        </g>
      ))}
      <Bar x={222.4} y={62} w={39.6} h={21.6} r={2.8} in={ground} />
      <Bar x={231} y={65.4} w={22.4} h={14.8} r={1.6} in={paper} />
      <Bar x={233} y={67.4} w={11} h={1.6} in={title} />
      <Bar x={233} y={70.4} w={18.4} h={3} r={0.8} in={picture} />
      <Bar x={233} y={74.6} w={18.4} h={3.4} r={0.8} in={button} />
      {([[95, 11, p.blue], [137.8, 7, p.green], [180.6, 18, p.blue], [223.4, 15, p.menu[4]!]] as const).map(([x, w, icon]) => (
        <g key={x}>
          <Bar x={x} y={86} w={2.8} h={2.8} r={0.8} in={icon} />
          <Bar x={x + 4.4} y={86.5} w={w} h={1.8} in={p.name} />
        </g>
      ))}
    </>
  );
}

/** "Changed": who, what, where to, when. The first line is the person's own. */
function Changed({ paints: p, rows = 4 }: { paints: Paints; rows?: number }) {
  const lines = [
    [43, 34, 205, 15, p.green],
    [37, 24, 215, 5, p.green],
    [50, 26, 206, 14, p.blue],
    [52, 20, 213, 7, p.green],
  ] as const;
  return (
    <>
      <Bar x={95} y={96.6} w={33} h={2.6} in={p.ink} />
      {lines.slice(0, rows).map(([name, note, x, w, tag], index) => (
        <g key={name} transform={`translate(0 ${104.4 + index * 10.8})`}>
          <Dot x={97.8} y={2.6} r={2.9} in={index === 0 ? p.me : p.soft} />
          <Bar x={103} y={0} w={name} in={p.name} />
          <Bar x={103} y={4} w={note} h={1.5} in={p.faint} />
          <Bar x={x} y={0.8} w={w} h={3.6} r={1} in={tag} />
          <Bar x={227} y={1.6} w={15} h={1.7} in={p.faint} />
          <Bar x={251} y={1.6} w={10} h={1.7} in={p.faint} />
          <Bar x={94} y={7.8} w={168} h={0.6} r={0} in={p.line} />
        </g>
      ))}
    </>
  );
}

/** A branch's name in its small box, always in the screen's own colors: it is what More detail adds. */
function Branch({ x, y, w }: { x: number; y: number; w: number }) {
  return (
    <>
      <Bar x={x} y={y} w={w} h={4.4} r={1.3} in="fill-meter-track" />
      <Dot x={x + 2.6} y={y + 2.2} r={0.8} in={FULL.name} />
      <Bar x={x + 4.8} y={y + 1.5} w={w - 6.8} h={1.4} in={FULL.name} />
    </>
  );
}

/** An agent at work: the halftone sea of a row, in one still moment with all its dots up. */
const SEA = seaDots(14, 12, 3.5, 0.92, { air: 0.1 });

function HomeScreen() {
  return (
    <Screen paints={FULL}>
      <HomeSide paints={FULL} />
      <Greeting paints={FULL} />
      <Recent paints={FULL} />
      <Changed paints={FULL} />
    </Screen>
  );
}

/** What More detail adds to Home: the agents at work, with the branch each is on. */
export function HomeAdds() {
  const agents = [
    { name: 29, note: 32, branch: [194.4, 26], since: 253 },
    { name: 27, note: 22, branch: [197.4, 23], since: 253 },
    { name: 26, note: 25, branch: null, since: 256 },
  ] as const;
  return (
    <Screen paints={QUIET}>
      <HomeSide paints={QUIET} />
      <Greeting paints={QUIET} />
      <Bar x={95} y={56.4} w={21} h={2.8} in={FULL.ink} />
      {agents.map(({ name, note, branch, since }, index) => (
        <g key={name} transform={`translate(0 ${64.4 + index * 10.8})`}>
          <g transform="translate(94.1 0) scale(0.472)" className="fill-sea">
            {SEA.map((dot) => (
              <circle key={`${dot.x} ${dot.y}`} cx={dot.x} cy={dot.y} r={dot.r} />
            ))}
          </g>
          <Bar x={103} y={0} w={name} h={2.2} in={FULL.ink} />
          <Bar x={103} y={4.2} w={note} h={1.6} in={FULL.text} />
          {branch ? <Branch x={branch[0]} y={0.6} w={branch[1]} /> : null}
          <Bar x={223} y={1.2} w={3.2} h={3.2} r={1} in={FULL.menu[7]!} />
          <Bar x={227.4} y={2} w={14.6} h={1.7} in={FULL.text} />
          <Bar x={since} y={2} w={261 - since} h={1.7} in={FULL.text} />
          <Bar x={94} y={8} w={168} h={0.6} r={0} in={FULL.line} />
        </g>
      ))}
      <g transform="translate(0 44.8)">
        <Recent paints={QUIET} />
        <Changed paints={QUIET} rows={3} />
      </g>
    </Screen>
  );
}

/** What More detail adds to Code: the branch, and the lines that changed. */
export function CodeAdds() {
  const p = QUIET;
  const lines = [
    [173, 70, FULL.text],
    [176, 74, "fill-destructive/70"],
    [176, 86, "fill-destructive/70"],
    [176, 80, FULL.green],
    [179, 12, FULL.green],
    [179, 19, FULL.green],
    [176, 6, FULL.green],
    [176, 54, FULL.green],
    [176, 72, FULL.green],
  ] as const;
  return (
    <Screen paints={p} marked={81.6}>
      <Bar x={22.4} y={3.8} w={7} h={2.2} in={p.ink} />
      <Bar x={25} y={11.4} w={16.6} in={p.name} />
      <Bar x={15.6} y={18} w={50.6} h={5.6} r={1.6} in={p.soft} />
      {[19, 10, 16].map((w, index) => (
        <g key={w} transform={`translate(0 ${19.8 + index * 5.6})`}>
          <Bar x={25.4} y={0} w={w} in={p.name} />
          <Bar x={62} y={0.1} w={2.4} h={1.8} in={p.faint} />
        </g>
      ))}
      <Bar x={17} y={39} w={14} h={1.6} in={p.name} />
      <Bar x={15.6} y={42.8} w={50.6} h={34.8} r={2.4} in={p.soft} />
      {([[25.4, 18], [29, 14], [29, 22], [29, 25], [29, 23], [29, 19]] as const).map(([x, w], index) => (
        <Bar key={w} x={x} y={45.2 + index * 5.6} w={w} in={p.name} />
      ))}

      {/* The chat beside the change: what was asked at the right, what the agent says at the left. */}
      <Bar x={147.6} y={0} w={0.6} h={180} r={0} in={p.line} />
      <Bar x={76} y={3.8} w={24} h={2.2} in={p.ink} />
      <Bar x={89} y={13.6} w={54.8} h={13.2} r={2.8} in={p.soft} />
      <Bar x={91.8} y={16.8} w={48} in={p.name} />
      <Bar x={91.8} y={21.6} w={29.6} in={p.name} />
      <Bar x={72} y={31} w={28} h={1.7} in={p.faint} />
      <Bar x={72} y={38.8} w={69} in={p.name} />
      <Bar x={72} y={43.6} w={70.6} in={p.name} />
      <Bar x={72} y={48.4} w={24.6} in={p.name} />
      <Box x={72.4} y={55.2} w={71} h={8.4} r={2} in={p.box} />
      <Bar x={79.8} y={58.4} w={20.6} in={p.name} />
      <Bar x={86.6} y={67.2} w={57.2} h={13.2} r={2.8} in={p.soft} />
      <Bar x={89.4} y={70.4} w={41.6} in={p.name} />
      <Bar x={89.4} y={75.2} w={14.6} in={p.name} />
      <Bar x={72} y={84.6} w={31} h={1.7} in={p.faint} />
      <Bar x={72} y={92.4} w={66.4} in={p.name} />
      <Bar x={72} y={97.2} w={61} in={p.name} />
      <Box x={71.6} y={148.4} w={72.8} h={28} r={3.4} in={p.box} />
      <Bar x={83} y={150.4} w={31.8} h={5} r={1.2} in={p.soft} />
      <Bar x={74.8} y={159.6} w={24} in={p.faint} />
      <Dot x={76.8} y={171.2} r={2.8} in={p.soft} />
      <Dot x={139.4} y={171.2} r={2.8} in={p.name} />

      {/* The change: its name, its branch, what it is about and the files in it, the first one open. */}
      <Bar x={156} y={3.8} w={24} h={2.2} in={p.ink} />
      <Bar x={160} y={17.4} w={70} h={5.2} r={1.8} in={p.ink} />
      <Bar x={260} y={16.8} w={16} h={7.2} r={1.8} in={p.name} />
      <Bar x={160} y={25.6} w={51} h={1.7} in={p.faint} />
      <Branch x={214} y={24.2} w={25} />
      <Bar x={160} y={34.4} w={116} h={27.6} r={2.4} in={p.soft} />
      <Bar x={164.4} y={39.4} w={27} in={p.name} />
      <Bar x={164.4} y={46.8} w={8.8} h={1.6} in={p.name} />
      <Bar x={177.6} y={45.6} w={80} h={4} r={0.9} in={p.name} />
      <Bar x={164.4} y={54} w={5.6} h={1.6} in={p.name} />
      <Bar x={177.6} y={52.8} w={5.2} h={4} r={0.9} in={p.ink} />
      <Bar x={160.8} y={70} w={22.4} h={2.4} in={p.ink} />
      <Bar x={160.8} y={77.4} w={41.6} in={p.name} />
      <Bar x={160.8} y={81.4} w={19} h={1.5} in={p.faint} />
      <Bar x={254.6} y={78} w={7} h={3.8} r={1} in={p.faint} />
      <Bar x={263.6} y={78} w={6.4} h={3.8} r={1} in={p.faint} />

      <Box x={161.2} y={86} w={113.6} h={43.2} r={2} in="fill-background stroke-switch-off" />
      <Bar x={161.6} y={91.6} w={112.8} h={8.4} r={0} in="fill-diff-removed" />
      <Bar x={161.6} y={100} w={112.8} h={24} r={0} in="fill-diff-added" />
      <path d="M161.6 124H274.4V127.2A1.6 1.6 0 0 1 272.8 128.8H163.2A1.6 1.6 0 0 1 161.6 127.2Z" className="fill-subtle" />
      <Bar x={165} y={125.7} w={15} h={1.5} in={FULL.text} />
      {lines.map(([x, w, color], index) => (
        <g key={w} transform={`translate(0 ${88.6 + index * 4})`}>
          <Bar x={165} y={0} w={3} h={1.6} in={color} />
          <Bar x={x} y={0} w={w} h={1.6} in={color} />
        </g>
      ))}

      <Bar x={160} y={133} w={116} h={0.6} r={0} in={p.line} />
      {([[41.8, 20], [49, 22]] as const).map(([name, note], index) => (
        <g key={name} transform={`translate(0 ${136.4 + index * 11.2})`}>
          <Bar x={160.8} y={0} w={name} in={p.name} />
          <Bar x={160.8} y={4} w={note} h={1.5} in={p.faint} />
          <Bar x={263.6} y={0.6} w={6.4} h={3.8} r={1} in={p.faint} />
          <Bar x={160} y={7.8} w={116} h={0.6} r={0} in={p.line} />
        </g>
      ))}
      <Dot x={163.2} y={164.8} r={2.4} in={p.soft} />
      <Bar x={167.6} y={163.8} w={28} in={p.name} />
      <Bar x={260} y={164} w={10} h={1.6} in={p.faint} />
    </Screen>
  );
}

/** A screen in its frame, light or dark whatever the page is. `system` is one half of each. */
export function Picture({ mode, className, children }: { mode: "light" | "dark" | "system"; className?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "relative block aspect-[8/5] overflow-hidden rounded-[11px] after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-foreground/15",
        className,
      )}
    >
      {/* White is a step softer beside a dark page. */}
      {mode === "dark" ? null : <span className="light block dark:opacity-95">{children}</span>}
      {mode === "light" ? null : <span className={cn("dark block", mode === "system" && "absolute inset-0 [clip-path:inset(0_0_0_50%)]")}>{children}</span>}
    </span>
  );
}

export function HomePicture({ mode }: { mode: "light" | "dark" | "system" }) {
  return (
    <Picture mode={mode}>
      <HomeScreen />
    </Picture>
  );
}
