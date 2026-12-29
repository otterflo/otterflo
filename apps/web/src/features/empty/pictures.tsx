import type { ReactNode } from "react";
import { paint, type ColorPair } from "@otterflo/ui/lib/color-pair";

/*
 * The pictures of pages with nothing on them, for `EmptyState`'s `picture`: one page, one picture, of
 * what the page is for. They take no props, and are light or dark by the theme around them.
 */

/** A drawing of what the page is for, 184 by 128. */
function Drawing({ children }: { children: ReactNode }) {
  return (
    <svg width="184" height="128" viewBox="0 0 184 128" fill="none" aria-hidden="true" className="mb-9 h-auto max-w-full">
      {children}
    </svg>
  );
}

function Box({ x, y, w, h, r, fill }: { x: number; y: number; w: number; h: number; r: number; fill: ColorPair }) {
  return <rect x={x} y={y} width={w} height={h} rx={r} {...paint({ fill })} />;
}

/** A line of words, too small to read. */
function Words({ h = 8, ...line }: { x: number; y: number; w: number; h?: number; fill: ColorPair }) {
  return <Box {...line} h={h} r={h / 2} />;
}

const PINK = {
  strong: ["#CF3F66", "#EE9DB3"],
  ground: ["#FBEDF1", "#41292F"],
  row: ["#FFFFFF", "#553640"],
  words: ["#E9A7B9", "#A86578"],
  check: ["#FFFFFF", "#41292F"],
} as const;

/** Inbox: three rows, each one done. */
export function InboxPicture() {
  return (
    <Drawing>
      <Box x={0} y={0} w={184} h={128} r={14} fill={PINK.ground} />
      {[
        { y: 12, words: 84 },
        { y: 49, words: 104 },
        { y: 86, words: 64 },
      ].map(({ y, words }) => (
        <g key={y}>
          <Box x={12} y={y} w={160} h={30} r={8} fill={PINK.row} />
          <circle cx="29" cy={y + 15} r="8" {...paint({ fill: PINK.strong })} />
          <path d={`M25.6 ${y + 15.2}l2.5 2.4 4.3-4.8`} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...paint({ stroke: PINK.check })} />
          <Words x={47} y={y + 11} w={words} fill={PINK.words} />
        </g>
      ))}
    </Drawing>
  );
}

const BLUE = { strong: ["#2C6CE0", "#8FB4F5"], edge: ["#9EBBF1", "#5F82BD"], ground: ["#EDF3FD", "#2B3444"], words: ["#C9DAF8", "#4A6592"] } as const;

/** A page that isn't there: its outline, and a magnifier over it. */
export function MissingPicture() {
  return (
    <Drawing>
      <path d="M56 2h44l24 24v88a12 12 0 0 1-12 12H56a12 12 0 0 1-12-12V14A12 12 0 0 1 56 2Z" strokeWidth="2" strokeDasharray="6 6" {...paint({ fill: BLUE.ground, stroke: BLUE.edge })} />
      <path d="M100 2v16a8 8 0 0 0 8 8h16" strokeWidth="2" strokeDasharray="6 6" {...paint({ stroke: BLUE.edge })} />
      <Words x={60} y={42} w={40} fill={BLUE.words} />
      <Words x={60} y={60} w={28} fill={BLUE.words} />
      <circle cx="116" cy="84" r="20" strokeWidth="7" className="fill-background" {...paint({ stroke: BLUE.strong })} />
      <path d="M131 99l13 13" strokeWidth="9" strokeLinecap="round" {...paint({ stroke: BLUE.strong })} />
    </Drawing>
  );
}

const TEAL = { strong: ["#0C86A0", "#8AC5D1"], soft: ["#8FC7D3", "#2995AB"], words: ["#FFFFFF", "#1F1F1F"] } as const;

/** Chats: a message and its answer. */
export function ChatsPicture() {
  return (
    <Drawing>
      <path d="M20 3h84a20 20 0 0 1 20 20v20a20 20 0 0 1-20 20H6a6 6 0 0 1-6-6V23A20 20 0 0 1 20 3Z" {...paint({ fill: TEAL.strong })} />
      <Words x={20} y={21} w={82} fill={TEAL.words} />
      <Words x={20} y={37} w={54} fill={TEAL.words} />
      <path d="M94 75h72a18 18 0 0 1 18 18v26a6 6 0 0 1-6 6H94a18 18 0 0 1-18-18V93a18 18 0 0 1 18-18Z" {...paint({ fill: TEAL.soft })} />
      <Words x={96} y={96} w={66} fill={TEAL.words} />
    </Drawing>
  );
}

const GREEN = {
  strong: ["#278550", "#97C4AB"],
  soft: ["#9CC7AF", "#419465"],
  ground: ["#E7F2EC", "#1F3A2D"],
  card: ["#FFFFFF", "#2C5540"],
  note: ["#D3E6DB", "#3A6B51"],
  check: ["#FFFFFF", "#101F4C"],
} as const;

/** Tasks: a board with three cards to do and one done. */
export function TasksPicture() {
  return (
    <Drawing>
      {[0, 63, 126].map((x) => (
        <Box key={x} x={x} y={0} w={58} h={128} r={13} fill={GREEN.ground} />
      ))}
      {[
        { x: 6, y: 6, title: 30, note: 18 },
        { x: 6, y: 45, title: 22, note: 14 },
        { x: 69, y: 6, title: 22, note: 14 },
      ].map(({ x, y, title, note }) => (
        <g key={`${x} ${y}`}>
          <Box x={x} y={y} w={46} h={34} r={8} fill={GREEN.card} />
          <Words x={x + 8} y={y + 9} w={title} h={5} fill={GREEN.soft} />
          <Words x={x + 8} y={y + 19} w={note} h={5} fill={GREEN.note} />
        </g>
      ))}
      <Box x={132} y={6} w={46} h={34} r={8} fill={GREEN.strong} />
      <path d="m149.75 23.6 3.6 3.45 6.9-7.5" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" {...paint({ stroke: GREEN.check })} />
    </Drawing>
  );
}

const PURPLE = { strong: ["#7443D4", "#BCA5EA"], soft: ["#BFA9EB", "#855AD9"], ground: ["#F0EAFA", "#332851"] } as const;

/** Designs: an artboard with two shapes on it, picked. */
export function DesignsPicture() {
  return (
    <Drawing>
      <rect x="9" y="7" width="166" height="114" rx="3" strokeWidth="2" {...paint({ fill: PURPLE.ground, stroke: PURPLE.strong })} />
      <circle cx="63" cy="58" r="29" {...paint({ fill: PURPLE.soft })} />
      <Box x={80} y={69} w={70} h={29} r={9} fill={PURPLE.strong} />
      {[
        { x: 4, y: 2 },
        { x: 171, y: 2 },
        { x: 4, y: 117 },
        { x: 171, y: 117 },
      ].map(({ x, y }) => (
        <rect key={`${x} ${y}`} x={x} y={y} width="9" height="9" rx="2" strokeWidth="2" className="fill-background" {...paint({ stroke: PURPLE.strong })} />
      ))}
    </Drawing>
  );
}

const WINDOW = { ground: ["#39404D", "#1C1E22"], edge: ["#39404D", "#505050"], same: "#7C8596", added: "#93D8AE", removed: "#F4ABAB" } as const;

/** Code: a window with a few changed lines, dark in both modes. */
export function CodePicture() {
  return (
    <Drawing>
      <rect x="2.5" y="2.5" width="179" height="123" rx="13.5" {...paint({ fill: WINDOW.ground, stroke: WINDOW.edge })} />
      <path d="M22 46h8M26 42v8M22 64h8M26 60v8" stroke={WINDOW.added} strokeWidth="2" strokeLinecap="round" />
      <path d="M22 82h8" stroke={WINDOW.removed} strokeWidth="2" strokeLinecap="round" />
      {[
        { x: 42, y: 24, w: 66, color: WINDOW.same },
        { x: 42, y: 42, w: 118, color: WINDOW.added },
        { x: 56, y: 60, w: 78, color: WINDOW.added },
        { x: 56, y: 78, w: 58, color: WINDOW.removed },
        { x: 42, y: 96, w: 44, color: WINDOW.same },
      ].map(({ color, ...line }) => (
        <Words key={line.y} {...line} fill={[color, color]} />
      ))}
    </Drawing>
  );
}

const ORANGE = { strong: ["#D45F14", "#EAB28E"], soft: ["#EFC9B1", "#75503A"], ground: ["#FCF1E9", "#38291F"], picked: ["#F8DCCA", "#54392A"] } as const;

/** Routines: three weeks with every Monday marked. */
export function RoutinesPicture() {
  return (
    <Drawing>
      <Box x={0} y={0} w={184} h={128} r={16} fill={ORANGE.ground} />
      <Box x={9} y={9} w={26} h={110} r={13} fill={ORANGE.picked} />
      {["M", "T", "W", "T", "F", "S", "S"].map((day, index) => {
        const monday = index === 0;
        const x = monday ? 22 : 25 + index * 22.8;
        return (
          <g key={index}>
            <text x={x} y="28" textAnchor="middle" fontSize="11" fontWeight="600" className={monday ? "fill-foreground" : "fill-muted-foreground"}>
              {day}
            </text>
            {[47, 73, 99].map((y) => (
              <circle key={y} cx={x} cy={y} r={monday ? 8 : 4} {...paint({ fill: monday ? ORANGE.strong : ORANGE.soft })} />
            ))}
          </g>
        );
      })}
    </Drawing>
  );
}

const VIOLET = { strong: ["#6D48D6", "#B9A7EE"], soft: ["#BCABEC", "#7E5CDB"], ground: ["#EFEBFA", "#332B52"] } as const;

/** History: three changes, one under the other, the last one on top. */
export function HistoryPicture() {
  return (
    <Drawing>
      <rect x="15" y="16" width="3" height="96" {...paint({ fill: VIOLET.ground })} />
      {[
        { y: 0, w: 142, words: 80, fill: VIOLET.strong },
        { y: 48, w: 104, words: 56, fill: VIOLET.soft },
        { y: 96, w: 124, words: 76, fill: VIOLET.soft },
      ].map(({ y, w, words, fill }) => (
        <g key={y}>
          <Box x={42} y={y} w={w} h={32} r={10} fill={VIOLET.ground} />
          <Words x={56} y={y + 12} w={words} fill={fill} />
          <circle cx="16" cy={y + 16} r="9.5" strokeWidth="3" className="stroke-background" {...paint({ fill })} />
        </g>
      ))}
    </Drawing>
  );
}
