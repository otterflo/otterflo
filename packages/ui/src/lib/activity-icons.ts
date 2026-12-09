import type { IconSvgElement } from "@hugeicons/react"

/*
 * Otterflo's own left-bar icons (docs/design.md, "Left-bar icons"; Paper "Left bar icons · first
 * pass", the "Ours" bar): a 24 grid, 1.5 round strokes, pebble corners and a quiet wave. Every
 * other icon in the app stays Hugeicons.
 *
 * Each icon is Hugeicons' shape (`IconSvgElement`), so `HugeiconsIcon` draws it anywhere (the
 * command palette, a placeholder page). Two attributes mark the parts the activity bar treats
 * differently (`ActivityIcon` in components/activity-icon.tsx):
 * - `data-body`: the outline that takes the tint fill while the activity is open.
 * - `data-dot`: a dot, drawn as a round cap on a zero-length line; its value is the dot's
 *   diameter at the Regular weight.
 * Plugins is drawn at 45°: each of its parts carries the turn, since Hugeicons' shape has no groups.
 */

export type ActivityIconName = "home" | "search" | "inbox" | "chats" | "design" | "tasks" | "routines" | "plugins" | "apps"

const line = (d: string, key: string, body = false): [string, Record<string, string | number>] => [
  "path",
  { d, stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", key, ...(body ? { "data-body": "true" } : {}) },
]

const dot = (x: number, y: number, diameter: number, key: string, extra: Record<string, string> = {}): [string, Record<string, string | number>] => [
  "path",
  { d: `M${x} ${y}h.01`, stroke: "currentColor", strokeLinecap: "round", "data-dot": diameter, key, ...extra },
]

const PLUG_TURN = { transform: "rotate(-45 12 12)" }
const turned = (entry: [string, Record<string, string | number>]): [string, Record<string, string | number>] => [entry[0], { ...entry[1], ...PLUG_TURN }]

/** Home: a house with a wave in its door. */
export const HomeActivityIcon: IconSvgElement = [
  line("M4.5 10.6 11 5.1a1.6 1.6 0 0 1 2 0l6.5 5.5c.6.5 1 1.2 1 2V18a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 18v-5.4c0-.8.4-1.5 1-2z", "0", true),
  line("M8.5 16.2c1.2-1 2.3-1 3.5 0s2.3 1 3.5 0", "1"),
]

/** Search: a lens with a glint, the handle floating off it. */
export const SearchActivityIcon: IconSvgElement = [
  line("M16.5 10.5a6 6 0 1 1-12 0a6 6 0 1 1 12 0z", "0", true),
  line("M16 16l4 4", "1"),
  line("M7.7 9.3a3.1 3.1 0 0 1 2.4-2.1", "2"),
]

/** Inbox: a tall box with a low wave. */
export const InboxActivityIcon: IconSvgElement = [
  line("M8 3.5h8a4.5 4.5 0 0 1 4.5 4.5v8a4.5 4.5 0 0 1-4.5 4.5H8A4.5 4.5 0 0 1 3.5 16V8A4.5 4.5 0 0 1 8 3.5z", "0", true),
  line("M3.5 14.2q1.7 2 3.4 0t3.4 0 3.4 0 3.4 0 3.4 0", "1"),
]

/** Chats: a round bubble with three dots. */
export const ChatsActivityIcon: IconSvgElement = [
  line("M8.1 19.6A8.5 8.5 0 1 0 4.4 15.9l-.7 3.1c-.1.6.4 1.1 1 1z", "0", true),
  dot(8.3, 12, 1.9, "1"),
  dot(12, 12, 1.9, "2"),
  dot(15.7, 12, 1.9, "3"),
]

/** Design: a palette. */
export const DesignActivityIcon: IconSvgElement = [
  line("M12 3.5c-4.7 0-8.5 3.6-8.5 8.2 0 4.7 3.8 8.8 8.3 8.8 1 0 1.7-.8 1.7-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.8-1.7 1.7-1.7h2c2.4 0 4.3-1.9 4.3-4.3C20.5 7 16.7 3.5 12 3.5z", "0", true),
  dot(7.8, 11.6, 2.3, "1"),
  dot(9.6, 7.7, 2.3, "2"),
  dot(14.2, 7.3, 2.3, "3"),
]

/** Tasks: hanging columns, like a board. */
export const TasksActivityIcon: IconSvgElement = [
  line("M5.5 4.5h13a1.5 1.5 0 0 1 1.5 1.5v10a2 2 0 0 1-2 2h-1.5a2 2 0 0 1-2-2v-1.5h-5v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a1.5 1.5 0 0 1 1.5-1.5z", "0", true),
  line("M9.5 4.5v10M14.5 4.5v10", "1"),
]

/** Routines: plays on repeat. */
export const RoutinesActivityIcon: IconSvgElement = [
  line("M19.5 13A7.6 7.6 0 1 1 17 6.2", "0"),
  line("M18.6 3.4v3.5h-3.5", "1"),
  line("M10.4 9.2v5.6l4.4-2.8z", "2", true),
]

/** Plugins: a plug meeting its socket. */
export const PluginsActivityIcon: IconSvgElement = [
  turned(line("M9.6 7.8H7.9a4.2 4.2 0 0 0 0 8.4h1.7z", "0", true)),
  turned(dot(7.9, 10.6, 1.4, "1")),
  turned(dot(7.9, 13.4, 1.4, "2")),
  turned(line("M3.7 12c-1 0-1.7.5-2.3 1.3", "3")),
  turned(line("M14.4 7.8h1.7a4.2 4.2 0 0 1 0 8.4h-1.7z", "4", true)),
  turned(line("M14.4 10.4h-2M14.4 13.6h-2", "5")),
  turned(line("M20.3 12c1 0 1.7-.5 2.3-1.3", "6")),
]

/** Apps: four tiles, one of them round. Drawn for the set; no activity uses it. */
export const AppsActivityIcon: IconSvgElement = [
  line("M6 3.5h2a2.5 2.5 0 0 1 2.5 2.5v2A2.5 2.5 0 0 1 8 10.5H6A2.5 2.5 0 0 1 3.5 8V6A2.5 2.5 0 0 1 6 3.5z", "0", true),
  line("M20.5 7a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0z", "1", true),
  line("M6 13.5h2a2.5 2.5 0 0 1 2.5 2.5v2A2.5 2.5 0 0 1 8 20.5H6A2.5 2.5 0 0 1 3.5 18v-2A2.5 2.5 0 0 1 6 13.5z", "2", true),
  line("M16 13.5h2a2.5 2.5 0 0 1 2.5 2.5v2a2.5 2.5 0 0 1-2.5 2.5h-2a2.5 2.5 0 0 1-2.5-2.5v-2a2.5 2.5 0 0 1 2.5-2.5z", "3", true),
]

export const ACTIVITY_ICONS: Record<ActivityIconName, IconSvgElement> = {
  home: HomeActivityIcon,
  search: SearchActivityIcon,
  inbox: InboxActivityIcon,
  chats: ChatsActivityIcon,
  design: DesignActivityIcon,
  tasks: TasksActivityIcon,
  routines: RoutinesActivityIcon,
  plugins: PluginsActivityIcon,
  apps: AppsActivityIcon,
}

/** The weights the bar uses: Regular everywhere, Bold at 16px. */
export type ActivityIconWeight = "regular" | "bold"

export const ACTIVITY_ICON_STROKE: Record<ActivityIconWeight, number> = { regular: 1.5, bold: 2.1 }
/** How much bigger a dot draws at Bold (Paper's weights grid: .95 → 1.15 radius). */
export const ACTIVITY_ICON_DOT_SCALE: Record<ActivityIconWeight, number> = { regular: 1, bold: 1.2 }
