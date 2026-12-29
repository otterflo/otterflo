import type { ColorPair } from "@otterflo/ui/lib/color-pair"

/*
 * Otterflo's colorful icons as data: files, folders, team folders, apps and the places in the
 * left menu. `ColorIcon` (components/color-icon.tsx) draws them.
 *
 * A drawing is 32 units wide with air around it. Its shapes point at their colors by number, and
 * each color comes as a pair, for light and for dark: the shapes are the same in both.
 *
 * Names that are easy to mix up: `doc` is one page and `docs` is the Docs app; `data` is a data
 * file's braces and `database` is a database; `marketing` is a team's folder and `campaigns` an app.
 *
 * Every page loads all of it, so a new drawing should be as simple as these.
 */

/** An SVG element. `fill` and `stroke` are places in the drawing's `colors`; without one, that part isn't painted. */
export type ColorIconShape = readonly [
  tag: "path" | "rect" | "circle" | "ellipse",
  attributes: Readonly<{
    fill?: number
    stroke?: number
    strokeWidth?: number
    strokeLinecap?: "round"
    strokeLinejoin?: "round"
    transform?: string
    d?: string
    x?: number
    y?: number
    width?: number
    height?: number
    cx?: number
    cy?: number
    r?: number
    rx?: number
    ry?: number
  }>,
]

export interface ColorIconDrawing {
  colors: readonly ColorPair[]
  shapes: readonly ColorIconShape[]
}

const drawings = {
  agent: {
    colors: [["#98B5F1", "#3A72E4"], ["#1F5FE0", "#93B2F0"], ["#E6EDFC", "#19294A"]],
    shapes: [
      ["circle", { cx: 8.6, cy: 9.8, r: 3.4, fill: 0 }],
      ["circle", { cx: 23.4, cy: 9.8, r: 3.4, fill: 0 }],
      ["rect", { x: 5.6, y: 8, width: 20.8, height: 17.6, rx: 8.2, fill: 1 }],
      ["circle", { cx: 11.8, cy: 15, r: 1.7, fill: 2 }],
      ["circle", { cx: 20.2, cy: 15, r: 1.7, fill: 2 }],
      ["path", { d: "M12.6 18.9C13.84 18.9 14.76 20.7 16 20.7 C17.24 20.7 18.16 18.9 19.4 18.9", stroke: 2, strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  apps: {
    colors: [["#278550", "#97C4AB"], ["#D45F14", "#EAB28E"], ["#2C6CE0", "#9AB8F0"], ["#7443D4", "#BCA5EA"]],
    shapes: [
      ["rect", { x: 6.2, y: 6.2, width: 8.8, height: 8.8, rx: 2.7, fill: 0 }],
      ["circle", { cx: 21.4, cy: 10.6, r: 4.4, fill: 1 }],
      ["rect", { x: 6.2, y: 17, width: 8.8, height: 8.8, rx: 2.7, fill: 2 }],
      ["rect", { x: 17, y: 17, width: 8.8, height: 8.8, rx: 2.7, fill: 3 }],
    ],
  },
  audio: {
    colors: [["#EAB79D", "#D77544"], ["#D1622A", "#E9B499"]],
    shapes: [
      ["path", { d: "M7 14V18M25 14V18", stroke: 0, strokeWidth: 2.9, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M11.5 10V22M16 6.8V25.2M20.5 11.2V20.8", stroke: 1, strokeWidth: 2.9, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  boat: {
    colors: [["#91C4CE", "#2C8EA1"], ["#0F7F94", "#8CC2CC"]],
    shapes: [
      ["path", { d: "M14 7.6V17.8H7.8C8 13.8 10.2 10 14 7.6Z", fill: 0, stroke: 0, strokeWidth: 1.6, strokeLinejoin: "round" }],
      ["path", { d: "M17.8 9.6C21.2 11.6 23.4 14.4 24 17.8H17.8Z", fill: 1, stroke: 1, strokeWidth: 1.6, strokeLinejoin: "round" }],
      ["path", { d: "M6.8 21.8H25.2C24.2 24 22.4 25.2 20 25.2H12C9.6 25.2 7.8 24 6.8 21.8Z", fill: 1, stroke: 1, strokeWidth: 2, strokeLinejoin: "round" }],
    ],
  },
  brandkit: {
    colors: [["#7443D4", "#BCA5EA"], ["#F0EAFA", "#2D2247"], ["#BFA9EB", "#855AD9"]],
    shapes: [
      ["rect", { x: 5.8, y: 5.8, width: 8.8, height: 20.4, rx: 3, fill: 0 }],
      ["circle", { cx: 10.2, cy: 21.8, r: 1.7, fill: 1 }],
      ["path", { d: "M16.4 10.6L18.9 8.1A3 3 0 0 1 23.1 8.1L23.9 8.9A3 3 0 0 1 23.9 13.1L16.4 20.6Z", fill: 2 }],
      ["path", { d: "M17.6 26.2L25.2 18.6A3 3 0 0 1 26.2 20.8V23.2A3 3 0 0 1 23.2 26.2Z", fill: 2 }],
    ],
  },
  browser: {
    colors: [["#1379A6", "#3FA6D1"], ["#9BCFE4", "#B5DFEF"], ["#E7F4F9", "#123A4C"]],
    shapes: [
      ["path", { d: "M9 6.5H23A4 4 0 0 1 27 10.5V21.5A4 4 0 0 1 23 25.5H9A4 4 0 0 1 5 21.5V10.5A4 4 0 0 1 9 6.5Z", fill: 0 }],
      ["path", { d: "M9 6.5H23A4 4 0 0 1 27 10.5V12.2H5V10.5A4 4 0 0 1 9 6.5Z", fill: 1 }],
      ["circle", { cx: 9, cy: 9.4, r: 1.15, fill: 0 }],
      ["circle", { cx: 12.4, cy: 9.4, r: 1.15, fill: 0 }],
      ["path", { d: "M10.6 17.6C12.5 17.6 14 20.2 16 20.2C18 20.2 19.5 17.6 21.4 17.6", stroke: 2, strokeWidth: 2.1, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  buildings: {
    colors: [["#CEB2A4", "#A16C52"], ["#94583A", "#CCAFA0"], ["#F3EDE9", "#352722"]],
    shapes: [
      ["path", { d: "M6 13.4A2.4 2.4 0 0 1 8.4 11H13V22.6H6Z", fill: 0 }],
      ["path", { d: "M14.6 8.2A2.4 2.4 0 0 1 16.2 5.95L23 3.9A2.4 2.4 0 0 1 26 6.2V22.6H14.6Z", fill: 1 }],
      ["path", { d: "M18.4 10.6H22.2M18.4 14.4H22.2M18.4 18.2H22.2", stroke: 2, strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M6.4 26.2H25.6", stroke: 0, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  bulb: {
    colors: [["#2563E0", "#96B4F0"], ["#9BB7F1", "#3F76E4"], ["#E7EEFC", "#1A2A4A"]],
    shapes: [
      ["path", { d: "M16 5.4A8 8 0 0 0 11.1 19.7C11.9 20.3 12.3 20.9 12.3 21.7H19.7C19.7 20.9 20.1 20.3 20.9 19.7A8 8 0 0 0 16 5.4Z", fill: 0 }],
      ["rect", { x: 12.1, y: 23.2, width: 7.8, height: 3.4, rx: 1.7, fill: 1 }],
      ["path", { d: "M12.2 12.5C13.58 12.5 14.62 14.7 16 14.7 C17.38 14.7 18.42 12.5 19.8 12.5", stroke: 2, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  cad: {
    colors: [["#ADB8C7", "#617794"], ["#4C6585", "#A9B5C4"]],
    shapes: [
      ["path", { d: "M16 6.4L24.6 11.1L16 15.8L7.4 11.1Z", fill: 0, stroke: 0, strokeWidth: 2, strokeLinejoin: "round" }],
      ["ellipse", { cx: 16, cy: 11.1, rx: 3.7, ry: 2.05, fill: 1 }],
      ["path", { d: "M7 14L14.6 18.2V25.2L7 21Z", fill: 1, stroke: 1, strokeWidth: 2, strokeLinejoin: "round" }],
      ["path", { d: "M25 14L17.4 18.2V25.2L25 21Z", fill: 1, stroke: 1, strokeWidth: 2, strokeLinejoin: "round" }],
    ],
  },
  calendar: {
    colors: [["#CB3B5E", "#E6A1B2"], ["#F9E9ED", "#42202B"], ["#E7A5B5", "#D15371"]],
    shapes: [
      ["rect", { x: 6, y: 7.6, width: 20, height: 18.6, rx: 4.8, fill: 0 }],
      ["path", { d: "M9 7.6H13.4V9.8A2.2 2.2 0 0 1 9 9.8ZM18.6 7.6H23V9.8A2.2 2.2 0 0 1 18.6 9.8Z", fill: 1 }],
      ["path", { d: "M11.2 5.6V9.6M20.8 5.6V9.6", stroke: 2, strokeWidth: 2.3, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M10.6 14.4H21.4", stroke: 1, strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["circle", { cx: 11.2, cy: 19.6, r: 1.55, fill: 1 }],
      ["circle", { cx: 16, cy: 19.6, r: 1.55, fill: 1 }],
      ["rect", { x: 18.6, y: 17.4, width: 4.4, height: 4.4, rx: 1.5, fill: 2 }],
    ],
  },
  campaigns: {
    colors: [["#E1A2CA", "#C64D9A"], ["#BE358C", "#E09EC8"]],
    shapes: [
      ["path", { d: "M9.9 19.6L11.2 24.8A2.1 2.1 0 0 0 15.3 23.8L14.5 20.4Z", fill: 0 }],
      ["path", { d: "M9.6 11.6L19.9 6.6C21 6.1 22.2 6.8 22.2 8V22.4C22.2 23.6 21 24.3 19.9 23.8L9.6 19H8.6A3.7 3.7 0 0 1 8.6 11.6Z", fill: 1 }],
      ["path", { d: "M25.4 11.4C27 13.8 27 16.8 25.4 19.2", stroke: 0, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  chats: {
    colors: [["#8FC7D3", "#2995AB"], ["#0C86A0", "#8AC5D1"], ["#E4F2F5", "#14323B"]],
    shapes: [
      ["path", { d: "M15.36 7.54A6.6 6.6 0 0 1 26.2 14.9L26.9 17.2A.9 .9 0 0 1 25.8 18.3L23.08 17.83A9.9 9.9 0 0 0 15.36 7.54Z", fill: 0 }],
      ["path", { d: "M13.2 8.8A8.4 8.4 0 1 1 9.6 24.8L6.6 25.8A1 1 0 0 1 5.4 24.5L6.3 21.6A8.4 8.4 0 0 1 13.2 8.8Z", fill: 1 }],
      ["path", { d: "M8.8 15.75C10.4 15.75 11.6 18.05 13.2 18.05 C14.8 18.05 16 15.75 17.6 15.75", stroke: 2, strokeWidth: 2.1, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  code: {
    colors: [["#39404D", "#A0A3AA"], ["#E9EAEB", "#1F2227"], ["#A4A7AD", "#747A86"]],
    shapes: [
      ["rect", { x: 5.4, y: 6.8, width: 21.2, height: 18.4, rx: 4.6, fill: 0 }],
      ["path", { d: "M10.6 12.4L14.2 16L10.6 19.6", stroke: 1, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M17 19.4H21.2", stroke: 2, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  columns: {
    colors: [["#C4298B", "#E398C7"], ["#E49DCA", "#CB4399"]],
    shapes: [
      ["path", { d: "M16 6.6L24.6 10.8H7.4Z", fill: 0, stroke: 0, strokeWidth: 2.2, strokeLinejoin: "round" }],
      ["rect", { x: 7.8, y: 13.6, width: 3.4, height: 7.6, rx: 1.2, fill: 1 }],
      ["rect", { x: 14.3, y: 13.6, width: 3.4, height: 7.6, rx: 1.2, fill: 1 }],
      ["rect", { x: 20.8, y: 13.6, width: 3.4, height: 7.6, rx: 1.2, fill: 1 }],
      ["rect", { x: 5.8, y: 22.8, width: 20.4, height: 3.4, rx: 1.7, fill: 0 }],
    ],
  },
  computer: {
    colors: [["#ADB8C7", "#617794"], ["#4C6585", "#A9B5C4"], ["#EBEEF2", "#242A34"]],
    shapes: [
      ["rect", { x: 14.2, y: 20, width: 3.6, height: 5, rx: 0, fill: 0 }],
      ["rect", { x: 10.4, y: 23.8, width: 11.2, height: 2.8, rx: 1.4, fill: 0 }],
      ["rect", { x: 5, y: 6, width: 22, height: 15.6, rx: 4, fill: 1 }],
      ["path", { d: "M11 12.6C12.82 12.6 14.18 15 16 15 C17.82 15 19.18 12.6 21 12.6", stroke: 2, strokeWidth: 2.1, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  crm: {
    colors: [["#0F8074", "#8CC2BC"], ["#91C5BF", "#2C8F85"]],
    shapes: [
      ["circle", { cx: 11.8, cy: 11.2, r: 4.5, fill: 0 }],
      ["path", { d: "M4.8 24.6C4.8 20.2 7.8 17.6 11.8 17.6C15.8 17.6 18.8 20.2 18.8 24.6C18.8 25.5 18.2 26.1 17.3 26.1H6.3C5.4 26.1 4.8 25.5 4.8 24.6Z", fill: 0 }],
      ["rect", { x: 18.6, y: 7.6, width: 8.6, height: 2.9, rx: 1.45, fill: 1 }],
      ["rect", { x: 18.6, y: 12.8, width: 6.4, height: 2.9, rx: 1.45, fill: 1 }],
      ["rect", { x: 20, y: 18, width: 3.8, height: 2.9, rx: 1.45, fill: 1 }],
    ],
  },
  cup: {
    colors: [["#94583A", "#CCAFA0"], ["#CEB2A4", "#A16C52"]],
    shapes: [
      ["path", { d: "M21 15.2H22.4A3 3 0 0 1 22.4 21.2H20.4", stroke: 0, strokeWidth: 2.3, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M6.4 14.4A1.6 1.6 0 0 1 8 12.8H19.8A1.6 1.6 0 0 1 21.4 14.4V20.4A5.8 5.8 0 0 1 15.6 26.2H12.2A5.8 5.8 0 0 1 6.4 20.4Z", fill: 0 }],
      ["path", { d: "M11 10C10 8.6 12 7.2 11 5.8M16.8 10C15.8 8.6 17.8 7.2 16.8 5.8", stroke: 1, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  dashboards: {
    colors: [["#1484CF", "#8EC4E8"], ["#93C6E9", "#3093D5"]],
    shapes: [
      ["path", { d: "M6 20.2V16.4A2.4 2.4 0 0 1 8.4 14H8.8A2.4 2.4 0 0 1 11.2 16.4V20.2Z", fill: 0 }],
      ["path", { d: "M13.4 20.2V12A2.4 2.4 0 0 1 15.8 9.6H16.2A2.4 2.4 0 0 1 18.6 12V20.2Z", fill: 0 }],
      ["path", { d: "M20.8 20.2V8A2.4 2.4 0 0 1 23.2 5.6H23.6A2.4 2.4 0 0 1 26 8V20.2Z", fill: 0 }],
      ["path", { d: "M6 23.75C7.82 23.75 9.18 21.85 11 21.85 C12.82 21.85 14.18 23.75 16 23.75 C17.82 23.75 19.18 21.85 21 21.85 C22.82 21.85 24.18 23.75 26 23.75V23.8A2.8 2.8 0 0 1 23.2 26.6H8.8A2.8 2.8 0 0 1 6 23.8Z", fill: 1 }],
    ],
  },
  data: {
    colors: [["#0E8577", "#8BC4BE"], ["#90C7C0", "#2B9487"]],
    shapes: [
      ["path", { d: "M12.4 6.8H11.8A3 3 0 0 0 8.8 9.8V13A3 3 0 0 1 6 16A3 3 0 0 1 8.8 19V22.2A3 3 0 0 0 11.8 25.2H12.4M19.6 6.8H20.2A3 3 0 0 1 23.2 9.8V13A3 3 0 0 0 26 16A3 3 0 0 0 23.2 19V22.2A3 3 0 0 1 20.2 25.2H19.6", stroke: 0, strokeWidth: 2.6, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["circle", { cx: 13.6, cy: 16, r: 1.6, fill: 1 }],
      ["circle", { cx: 18.4, cy: 16, r: 1.6, fill: 1 }],
    ],
  },
  database: {
    colors: [["#98C1DC", "#3A88BD"], ["#1F78B4", "#93BEDB"], ["#E6F0F7", "#192F40"]],
    shapes: [
      ["ellipse", { cx: 16, cy: 9, rx: 9.2, ry: 3.6, fill: 0 }],
      ["path", { d: "M6.8 12.2C8.6 13.8 12 14.7 16 14.7S23.4 13.8 25.2 12.2V22.4C25.2 24.8 21 26.6 16 26.6S6.8 24.8 6.8 22.4Z", fill: 1 }],
      ["path", { d: "M9.6 19.6C11.4 20.4 13.6 20.8 16 20.8S20.6 20.4 22.4 19.6", stroke: 2, strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  designs: {
    colors: [["#7443D4", "#BCA5EA"], ["#F0EAFA", "#2D2247"], ["#BFA9EB", "#855AD9"]],
    shapes: [
      ["path", { d: "M16 5.8C10.2 5.8 5.8 10.2 5.8 15.8C5.8 21.6 10.3 26.2 15.4 26.2C16.8 26.2 17.6 25.2 17.6 24C17.6 23.4 17.4 22.9 17 22.5C16.6 22.1 16.4 21.6 16.4 21C16.4 19.8 17.4 18.9 18.6 18.9H21.4C24.2 18.9 26.2 17 26.2 14.4C26.2 9.5 21.6 5.8 16 5.8Z", fill: 0 }],
      ["circle", { cx: 10.7, cy: 16.2, r: 1.65, fill: 1 }],
      ["circle", { cx: 13.3, cy: 11.1, r: 1.65, fill: 1 }],
      ["circle", { cx: 19, cy: 10.6, r: 1.65, fill: 1 }],
      ["path", { d: "M23.4 20.4C24.9 22 25.8 23.1 25.8 24.2A2.4 2.4 0 0 1 21 24.2C21 23.1 21.9 22 23.4 20.4Z", fill: 2 }],
    ],
  },
  doc: {
    colors: [["#2C6CE0", "#9AB8F0"], ["#9EBBF1", "#457EE4"], ["#E8EFFC", "#1C2C4A"]],
    shapes: [
      ["path", { d: "M7.4 9.2A3.6 3.6 0 0 1 11 5.6H16.4V10.8A3.6 3.6 0 0 0 20 14.4H24.6V22.8A3.6 3.6 0 0 1 21 26.4H11A3.6 3.6 0 0 1 7.4 22.8Z", fill: 0 }],
      ["path", { d: "M19.2 7L23.4 11.6H20.2A1 1 0 0 1 19.2 10.6Z", fill: 1, stroke: 1, strokeWidth: 1.6, strokeLinejoin: "round" }],
      ["path", { d: "M11.8 17.4H16.8", stroke: 2, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M11.8 20.8C13.33 20.8 14.47 22.8 16 22.8 C17.53 22.8 18.67 20.8 20.2 20.8", stroke: 2, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  docs: {
    colors: [["#9EBBF1", "#457EE4"], ["#2C6CE0", "#9AB8F0"], ["#E8EFFC", "#1C2C4A"]],
    shapes: [
      ["path", { d: "M11.35 7.35L11.48 7.13L11.61 6.92L11.77 6.73L11.94 6.54L12.13 6.37L12.32 6.21L12.53 6.08L12.75 5.95L12.98 5.85L13.21 5.76L13.46 5.7L13.7 5.64L13.95 5.62L14.2 5.6L14.46 5.6L14.71 5.6L14.97 5.6L15.22 5.6L15.48 5.6L15.74 5.6L15.99 5.6L16.25 5.6L16.51 5.6L16.76 5.6L17.02 5.6L17.27 5.6L17.53 5.6L17.79 5.6L18.04 5.6L18.3 5.6L18.56 5.6L18.81 5.6L19.07 5.6L19.33 5.6L19.58 5.6L19.84 5.6L20.09 5.6L20.35 5.6L20.61 5.6L20.86 5.6L21.12 5.6L21.38 5.6L21.63 5.6L21.89 5.6L22.14 5.6L22.4 5.6L22.65 5.62L22.9 5.64L23.14 5.7L23.39 5.76L23.62 5.85L23.85 5.95L24.07 6.08L24.28 6.21L24.47 6.37L24.66 6.54L24.83 6.73L24.99 6.92L25.12 7.13L25.25 7.35L25.35 7.58L25.44 7.81L25.5 8.06L25.56 8.3L25.58 8.55L25.6 8.8L25.6 9.05L25.6 9.3L25.6 9.56L25.6 9.81L25.6 10.06L25.6 10.31L25.6 10.57L25.6 10.82L25.6 11.07L25.6 11.32L25.6 11.57L25.6 11.83L25.6 12.08L25.6 12.33L25.6 12.58L25.6 12.83L25.6 13.09L25.6 13.34L25.6 13.59L25.6 13.84L25.6 14.1L25.6 14.35L25.6 14.6L25.6 14.85L25.6 15.1L25.6 15.36L25.6 15.61L25.6 15.86L25.6 16.11L25.6 16.37L25.6 16.62L25.6 16.87L25.6 17.12L25.6 17.37L25.6 17.63L25.6 17.88L25.6 18.13L25.6 18.38L25.6 18.63L25.6 18.89L25.6 19.14L25.6 19.39L25.6 19.64L25.6 19.9L25.6 20.15L25.6 20.4L25.58 20.65L25.56 20.9L25.5 21.14L25.44 21.39L25.35 21.62L25.25 21.85L25.12 22.07L24.99 22.28L24.83 22.47L24.66 22.66L24.47 22.83L24.28 22.99L24.07 23.12L23.85 23.25L23.62 23.35L23.39 23.44L23.14 23.5L22.9 23.56L22.82 23.38L22.85 23.05L22.85 22.8L22.85 22.55L22.85 22.3L22.85 22.05L22.85 21.79L22.85 21.54L22.85 21.29L22.85 21.04L22.85 20.79L22.85 20.54L22.85 20.29L22.85 20.04L22.85 19.79L22.85 19.53L22.85 19.28L22.85 19.03L22.85 18.78L22.85 18.53L22.85 18.28L22.85 18.03L22.85 17.78L22.85 17.53L22.85 17.27L22.85 17.02L22.85 16.77L22.85 16.52L22.85 16.27L22.85 16.02L22.85 15.77L22.85 15.52L22.85 15.27L22.85 15.01L22.85 14.76L22.85 14.51L22.85 14.26L22.85 14.01L22.85 13.76L22.85 13.51L22.85 13.26L22.85 13.01L22.85 12.75L22.85 12.5L22.85 12.25L22.85 12L22.85 11.75L22.82 11.42L22.8 11.09L22.72 10.77L22.64 10.45L22.52 10.15L22.39 9.84L22.22 9.56L22.05 9.28L21.83 9.03L21.62 8.78L21.37 8.57L21.12 8.35L20.84 8.18L20.56 8.01L20.25 7.88L19.95 7.76L19.63 7.68L19.31 7.6L18.98 7.58L18.65 7.55L18.4 7.55L18.14 7.55L17.89 7.55L17.63 7.55L17.38 7.55L17.12 7.55L16.87 7.55L16.62 7.55L16.36 7.55L16.11 7.55L15.85 7.55L15.6 7.55L15.34 7.55L15.09 7.55L14.84 7.55L14.58 7.55L14.33 7.55L14.07 7.55L13.82 7.55L13.56 7.55L13.31 7.55L13.06 7.55L12.8 7.55L12.55 7.55L12.29 7.55L12.04 7.55L11.78 7.55L11.53 7.55L11.28 7.55Z", fill: 0 }],
      ["rect", { x: 7.15, y: 9.15, width: 14.1, height: 16.5, rx: 2.7, fill: 1 }],
      ["path", { d: "M10.2 14H15.2", stroke: 2, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M10.2 19.2C11.66 19.2 12.74 21.2 14.2 21.2 C15.66 21.2 16.74 19.2 18.2 19.2", stroke: 2, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  favorite: {
    colors: [["#EED18F", "#DFA628"], ["#DB9A0B", "#EECF8A"]],
    shapes: [
      ["path", { d: "M16 7.4L18.65 13.16L24.94 13.9L20.28 18.19L21.53 24.4L16 21.3L10.47 24.4L11.72 18.19L7.06 13.9L13.35 13.16Z", fill: 0, stroke: 0, strokeWidth: 2.4, strokeLinejoin: "round" }],
      ["path", { d: "M16 7.4L16 21.3L10.47 24.4L11.72 18.19L7.06 13.9L13.35 13.16Z", fill: 1, stroke: 1, strokeWidth: 2.4, strokeLinejoin: "round" }],
    ],
  },
  file: {
    colors: [["#B9BDC7", "#788194"], ["#667085", "#B6BAC4"]],
    shapes: [
      ["path", { d: "M7.4 9.2A3.6 3.6 0 0 1 11 5.6H16.4V10.8A3.6 3.6 0 0 0 20 14.4H24.6V22.8A3.6 3.6 0 0 1 21 26.4H11A3.6 3.6 0 0 1 7.4 22.8Z", fill: 0 }],
      ["path", { d: "M19.2 7L23.4 11.6H20.2A1 1 0 0 1 19.2 10.6Z", fill: 1, stroke: 1, strokeWidth: 1.6, strokeLinejoin: "round" }],
      ["path", { d: "M11.8 17.8H20.2M11.8 21.8H16.6", stroke: 1, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  flag: {
    colors: [["#EBB096", "#D96935"], ["#D4541A", "#EAAD91"]],
    shapes: [
      ["path", { d: "M8 6.8V25.6", stroke: 0, strokeWidth: 2.8, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M11 8.2C11 7.5 11.4 6.9 12 6.7C14.4 5.9 16.6 6.5 18.6 7.5C20.4 8.4 22.2 8.8 24.2 8.1C25 7.8 25.8 8.3 25.8 9.1V17C25.8 17.6 25.4 18.2 24.8 18.4C22.4 19.2 20.2 18.7 18.2 17.7C16.2 16.7 14.4 16.5 12.4 17.1C11.7 17.3 11 16.8 11 16.1Z", fill: 1 }],
    ],
  },
  flame: {
    colors: [["#DB4327", "#EEA597"], ["#EEA99C", "#DF5A41"]],
    shapes: [
      ["path", { d: "M16.8 5C17.2 9.4 24.6 11.6 24.6 18.2A8.5 8.5 0 0 1 7.6 18.2C7.6 15 9 12.8 10.6 11.4C10.9 13.2 11.7 14.2 12.8 14.6C12.4 10.8 13.6 7 16.8 5Z", fill: 0 }],
      ["path", { d: "M16.2 15.6C18.4 17.4 20 18.9 20 21A3.8 3.8 0 0 1 12.4 21C12.4 18.9 14 17.4 16.2 15.6Z", fill: 1 }],
    ],
  },
  folder: {
    colors: [["#3985DB", "#A0C5EE"], ["#A4C7EF", "#5295E0"]],
    shapes: [
      ["path", { d: "M6 10.2A3.4 3.4 0 0 1 9.4 6.8H12.7A3.4 3.4 0 0 1 15.3 8L16.4 9.4H22.6A3.4 3.4 0 0 1 26 12.8V14H6Z", fill: 0 }],
      ["path", { d: "M6 14.1C7.82 14.1 9.18 12.3 11 12.3 C12.82 12.3 14.18 14.1 16 14.1 C17.82 14.1 19.18 12.3 21 12.3 C22.82 12.3 24.18 14.1 26 14.1V21.8A3.8 3.8 0 0 1 22.2 25.6H9.8A3.8 3.8 0 0 1 6 21.8Z", fill: 1 }],
    ],
  },
  font: {
    colors: [["#5E5AC8", "#B2B0E5"], ["#B5B3E6", "#716ECF"]],
    shapes: [
      ["path", { d: "M6.6 24L11.9 8.4L17.2 24M8.5 18.8H15.3", stroke: 0, strokeWidth: 2.8, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["circle", { cx: 22.2, cy: 20.7, r: 3, stroke: 1, strokeWidth: 2.5 }],
      ["path", { d: "M25.4 17V24", stroke: 1, strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  forms: {
    colors: [["#6A5FD0", "#B7B2E8"], ["#EFEDFA", "#2B2946"], ["#BAB5E9", "#7C72D6"]],
    shapes: [
      ["rect", { x: 7, y: 5.4, width: 18, height: 21.2, rx: 4.4, fill: 0 }],
      ["circle", { cx: 11.6, cy: 11, r: 1.7, fill: 1 }],
      ["path", { d: "M15.4 11H20.6", stroke: 1, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["circle", { cx: 11.6, cy: 15.8, r: 1.7, fill: 1 }],
      ["path", { d: "M15.4 15.8H19", stroke: 1, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["rect", { x: 10.2, y: 19.6, width: 11.6, height: 3.8, rx: 1.9, fill: 2 }],
    ],
  },
  fromchats: {
    colors: [["#0A859F", "#8AC5D1"], ["#8FC7D3", "#2995AB"], ["#E4F2F5", "#14323B"]],
    shapes: [
      ["path", { d: "M6 10.2A3.4 3.4 0 0 1 9.4 6.8H12.7A3.4 3.4 0 0 1 15.3 8L16.4 9.4H22.6A3.4 3.4 0 0 1 26 12.8V14H6Z", fill: 0 }],
      ["path", { d: "M6 14.1C7.82 14.1 9.18 12.3 11 12.3 C12.82 12.3 14.18 14.1 16 14.1 C17.82 14.1 19.18 12.3 21 12.3 C22.82 12.3 24.18 14.1 26 14.1V16.26A7 7 0 0 0 16 25.6H9.8A3.8 3.8 0 0 1 6 21.8Z", fill: 1 }],
      ["path", { d: "M22 17A5 5 0 1 1 19.8 26.5L17.9 27.2A.8 .8 0 0 1 16.9 26.2L17.6 24.3A5 5 0 0 1 22 17Z", fill: 0 }],
      ["path", { d: "M19.4 21.2C20.35 21.2 21.05 22.8 22 22.8 C22.95 22.8 23.65 21.2 24.6 21.2", stroke: 2, strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  git: {
    colors: [["#A4A7AD", "#747A86"], ["#39404D", "#A0A3AA"], ["#E9EAEB", "#1F2227"]],
    shapes: [
      ["path", { d: "M22 11.4C22 18.8 15.4 15.4 10.6 20.6", stroke: 0, strokeWidth: 3, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M10 9V23", stroke: 1, strokeWidth: 3, strokeLinecap: "round" }],
      ["circle", { cx: 10, cy: 8.6, r: 3.8, fill: 1 }],
      ["circle", { cx: 10, cy: 23.4, r: 3.8, fill: 1 }],
      ["circle", { cx: 22, cy: 10.2, r: 3.8, fill: 0 }],
      ["circle", { cx: 10, cy: 8.6, r: 1.3, fill: 2 }],
      ["circle", { cx: 10, cy: 23.4, r: 1.3, fill: 2 }],
      ["circle", { cx: 22, cy: 10.2, r: 1.3, fill: 2 }],
    ],
  },
  globe: {
    colors: [["#D43D78", "#EAA2BE"], ["#EBA6C1", "#D95488"], ["#FAEAF0", "#442131"]],
    shapes: [
      ["path", { d: "M6.46 19.75A10 10 0 1 1 25.54 19.75C23.8 19.75 22.51 17.85 20.77 17.85 C19.03 17.85 17.74 19.75 16 19.75 C14.26 19.75 12.97 17.85 11.23 17.85 C9.49 17.85 8.2 19.75 6.46 19.75Z", fill: 0 }],
      ["path", { d: "M6.46 19.75C8.2 19.75 9.49 17.85 11.23 17.85 C12.97 17.85 14.26 19.75 16 19.75 C17.74 19.75 19.03 17.85 20.77 17.85 C22.51 17.85 23.8 19.75 25.54 19.75A10 10 0 0 1 6.46 19.75Z", fill: 1 }],
      ["ellipse", { cx: 16, cy: 16, rx: 4.3, ry: 9.2, stroke: 2, strokeWidth: 1.6 }],
      ["path", { d: "M8 12H24", stroke: 2, strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  history: {
    colors: [["#6D48D6", "#B9A7EE"], ["#BCABEC", "#7E5CDB"], ["#EFEBFA", "#2D2247"]],
    shapes: [
      ["path", { d: "M6.6 17.9A9.6 9.6 0 1 1 25.4 17.9C24.1 17.9 23.1 16.6 21.6 16.6C20.1 16.6 19 18.6 17.3 18.6C15.6 18.6 14.6 16.6 12.9 16.6C11.3 16.6 10.2 18.6 8.6 18.6C7.9 18.6 7.2 18.4 6.6 17.9Z", fill: 0 }],
      ["path", { d: "M6.6 17.9C7.2 18.4 7.9 18.6 8.6 18.6C10.2 18.6 11.3 16.6 12.9 16.6C14.6 16.6 15.6 18.6 17.3 18.6C19 18.6 20.1 16.6 21.6 16.6C23.1 16.6 24.1 17.9 25.4 17.9A9.6 9.6 0 0 1 6.6 17.9Z", fill: 1 }],
      ["path", { d: "M16 9.8V13.8H12.6", stroke: 2, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  home: {
    colors: [["#1F5FE0", "#93B2F0"], ["#98B5F1", "#3A72E4"], ["#E6EDFC", "#19294A"]],
    shapes: [
      ["path", { d: "M6 20.35V14.2C6 13.2 6.45 12.3 7.2 11.7L14.6 5.7A2.2 2.2 0 0 1 17.4 5.7L24.8 11.7C25.55 12.3 26 13.2 26 14.2V20.35C24.18 20.35 22.82 18.45 21 18.45 C19.18 18.45 17.82 20.35 16 20.35 C14.18 20.35 12.82 18.45 11 18.45 C9.18 18.45 7.82 20.35 6 20.35Z", fill: 0 }],
      ["path", { d: "M6 22.75C7.82 22.75 9.18 20.85 11 20.85 C12.82 20.85 14.18 22.75 16 22.75 C17.82 22.75 19.18 20.85 21 20.85 C22.82 20.85 24.18 22.75 26 22.75V23.4A3 3 0 0 1 23 26.4H9A3 3 0 0 1 6 23.4Z", fill: 1 }],
      ["circle", { cx: 16, cy: 13.4, r: 2.3, fill: 2 }],
    ],
  },
  image: {
    colors: [["#DFA5DB", "#C153B9"], ["#B93BB0", "#DDA1D9"]],
    shapes: [
      ["rect", { x: 5.6, y: 6.6, width: 20.8, height: 18.8, rx: 4.8, fill: 0 }],
      ["circle", { cx: 11.8, cy: 12, r: 2.3, fill: 1 }],
      ["path", { d: "M5.6 20.6C8.4 17.2 10.8 17.2 13 19.2C15 21 16.6 14.6 20.2 14.6C22.8 14.6 24.8 16.8 26.4 19V20.6A4.8 4.8 0 0 1 21.6 25.4H10.4A4.8 4.8 0 0 1 5.6 20.6Z", fill: 1 }],
    ],
  },
  inbox: {
    colors: [["#E9A7B9", "#D55678"], ["#CF3F66", "#E8A3B6"]],
    shapes: [
      ["rect", { x: 6, y: 6, width: 20, height: 20, rx: 5.6, fill: 0 }],
      ["path", { d: "M6 16.5C7.82 16.5 9.18 18.7 11 18.7 C12.82 18.7 14.18 16.5 16 16.5 C17.82 16.5 19.18 18.7 21 18.7 C22.82 18.7 24.18 16.5 26 16.5V20.4A5.6 5.6 0 0 1 20.4 26H11.6A5.6 5.6 0 0 1 6 20.4Z", fill: 1 }],
      ["rect", { x: 11.2, y: 10.2, width: 9.6, height: 2.8, rx: 1.4, fill: 1 }],
    ],
  },
  leaf: {
    colors: [["#4B8F2B", "#A9C999"], ["#ACCB9D", "#619C44"]],
    shapes: [
      ["path", { d: "M10 22L6.6 25.6", stroke: 0, strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M25 5.8C26.6 16.4 21.6 24.8 14 24.8C9.8 24.8 7 21.9 7 17.9C7 10.4 14.4 6 25 5.8Z", fill: 0 }],
      ["path", { d: "M25 5.8C26.6 16.4 21.6 24.8 14 24.8C12.2 24.8 10.6 24.2 9.4 23.2Z", fill: 1 }],
    ],
  },
  lighthouse: {
    colors: [["#90C4CE", "#2B8EA2"], ["#0E7F95", "#8BC2CC"], ["#E4F1F3", "#153138"]],
    shapes: [
      ["path", { d: "M22.4 9.7L26 8.3V12.7L22.4 11.3Z", fill: 0, stroke: 0, strokeWidth: 1.6, strokeLinejoin: "round" }],
      ["path", { d: "M9.6 9.7L6 8.3V12.7L9.6 11.3Z", fill: 0, stroke: 0, strokeWidth: 1.6, strokeLinejoin: "round" }],
      ["path", { d: "M13.6 6.8L16 5.2L18.4 6.8Z", fill: 1, stroke: 1, strokeWidth: 1.4, strokeLinejoin: "round" }],
      ["rect", { x: 12.6, y: 8.6, width: 6.8, height: 3.8, rx: 1.2, fill: 1 }],
      ["path", { d: "M13.6 14.6H18.4L19.6 21.2H12.4Z", fill: 1, stroke: 1, strokeWidth: 1.6, strokeLinejoin: "round" }],
      ["path", { d: "M13.8 17.7H18.2", stroke: 2, strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M6.6 24.1C8.31 24.1 9.59 25.9 11.3 25.9 C13.01 25.9 14.29 24.1 16 24.1 C17.71 24.1 18.99 25.9 20.7 25.9 C22.41 25.9 23.69 24.1 25.4 24.1", stroke: 0, strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  link: {
    colors: [["#93C6E9", "#3093D5"], ["#1484CF", "#8EC4E8"]],
    shapes: [
      ["rect", { x: 14.6, y: 12.2, width: 13, height: 7.6, rx: 3.8, transform: "rotate(-45 16 16)", stroke: 0, strokeWidth: 2.7 }],
      ["rect", { x: 4.4, y: 12.2, width: 13, height: 7.6, rx: 3.8, transform: "rotate(-45 16 16)", stroke: 1, strokeWidth: 2.7 }],
    ],
  },
  mail: {
    colors: [["#EAA9A4", "#D75B52"], ["#D1453A", "#E9A6A0"], ["#FAEBE9", "#442322"]],
    shapes: [
      ["rect", { x: 5.6, y: 7.6, width: 20.8, height: 17.4, rx: 4, fill: 0 }],
      ["path", { d: "M5.6 12.8C10.2 13 11.6 18.2 16 18.2C20.4 18.2 21.8 13 26.4 12.8V21A4 4 0 0 1 22.4 25H9.6A4 4 0 0 1 5.6 21Z", fill: 1 }],
      ["path", { d: "M5.6 12.8C10.2 13 11.6 18.2 16 18.2C20.4 18.2 21.8 13 26.4 12.8", stroke: 2, strokeWidth: 1.7 }],
      ["circle", { cx: 16, cy: 12.2, r: 1.9, fill: 1 }],
    ],
  },
  marketing: {
    colors: [["#BE358C", "#E09EC8"], ["#E1A2CA", "#C64D9A"]],
    shapes: [
      ["path", { d: "M8.4 18.8A7.6 7.6 0 0 1 23.6 18.8Z", fill: 0 }],
      ["path", { d: "M16 5.6V7.2M7 9.4L8.1 10.5M25 9.4L23.9 10.5", stroke: 1, strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M6.6 22.4C8.31 22.4 9.59 24.4 11.3 24.4 C13.01 24.4 14.29 22.4 16 22.4 C17.71 22.4 18.99 24.4 20.7 24.4 C22.41 24.4 23.69 22.4 25.4 22.4", stroke: 1, strokeWidth: 2.6, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  meetings: {
    colors: [["#9FC4D5", "#488EAE"], ["#2F7FA3", "#9BC2D3"], ["#E8F1F5", "#1D313C"]],
    shapes: [
      ["path", { d: "M21.4 14.2L25.3 11.3C26.1 10.7 27.2 11.3 27.2 12.3V19.7C27.2 20.7 26.1 21.3 25.3 20.7L21.4 17.8Z", fill: 0 }],
      ["rect", { x: 4.8, y: 8.6, width: 16, height: 14.8, rx: 4.4, fill: 1 }],
      ["path", { d: "M8.4 14.7C10 14.7 11.2 17.3 12.8 17.3 C14.4 17.3 15.6 14.7 17.2 14.7", stroke: 2, strokeWidth: 2.1, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  memory: {
    colors: [["#DDABC4", "#BE5E8E"], ["#B5487F", "#DBA7C2"]],
    shapes: [
      ["rect", { x: 6.4, y: 5.8, width: 19.2, height: 20.4, rx: 4.6, fill: 0 }],
      ["path", { d: "M12.8 6.6H19.2V15.8L16 13.6L12.8 15.8Z", fill: 1, stroke: 1, strokeWidth: 1.6, strokeLinejoin: "round" }],
      ["path", { d: "M10.8 20C12.69 20 14.11 22 16 22 C17.89 22 19.31 20 21.2 20", stroke: 1, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  mountain: {
    colors: [["#ACB8D7", "#6077B2"], ["#4A64A8", "#A8B5D5"], ["#EBEEF5", "#232A3D"]],
    shapes: [
      ["path", { d: "M21 12.6L26 24H15.6Z", fill: 0, stroke: 0, strokeWidth: 2, strokeLinejoin: "round" }],
      ["path", { d: "M13.2 7.4L20.8 24H5.8Z", fill: 1, stroke: 1, strokeWidth: 2, strokeLinejoin: "round" }],
      ["path", { d: "M13.2 7.6L15.4 12.4L13.2 11.6L11 12.4Z", fill: 2, stroke: 2, strokeWidth: 1, strokeLinejoin: "round" }],
    ],
  },
  pcb: {
    colors: [["#59860A", "#B1C78D"], ["#B4C992", "#70982E"], ["#EDF2E5", "#283319"]],
    shapes: [
      ["rect", { x: 6, y: 6, width: 20, height: 20, rx: 4.6, fill: 0 }],
      ["rect", { x: 15.6, y: 9.2, width: 7.2, height: 7.2, rx: 1.8, fill: 1 }],
      ["path", { d: "M10.6 10.8V15.2L14.6 19.2H21.2", stroke: 2, strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["circle", { cx: 10.6, cy: 10.4, r: 1.9, fill: 2 }],
      ["circle", { cx: 21.4, cy: 19.2, r: 1.9, fill: 2 }],
      ["path", { d: "M10.6 21.6H13", stroke: 2, strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  pdf: {
    colors: [["#ECA4A2", "#DA524C"], ["#D53A34", "#EBA09E"], ["#FAE9E9", "#452021"]],
    shapes: [
      ["path", { d: "M7.4 8.8A3.6 3.6 0 0 1 11 5.2H16.6V9A3 3 0 0 0 19.6 12H24.6V13.4H7.4Z", fill: 0 }],
      ["path", { d: "M19.4 6.4L23 9.4H20.4A1 1 0 0 1 19.4 8.4Z", fill: 0, stroke: 0, strokeWidth: 1.6, strokeLinejoin: "round" }],
      ["rect", { x: 4.8, y: 15, width: 22.4, height: 10.8, rx: 3.2, fill: 1 }],
      ["path", { d: "M8.4 22.7V18.1H9.8A1.45 1.45 0 0 1 9.8 21H8.4M14 18.1V22.7H15A2.3 2.3 0 0 0 15 18.1ZM20.7 22.7V18.1H23.4M20.7 20.5H22.9", stroke: 2, strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  pebbles: {
    colors: [["#A9740C", "#D6BC8A"], ["#D7BF8F", "#B38529"]],
    shapes: [
      ["rect", { x: 5.4, y: 19.6, width: 21.2, height: 7, rx: 3.5, fill: 0 }],
      ["rect", { x: 9.2, y: 12.2, width: 14.6, height: 6.4, rx: 3.2, fill: 1 }],
      ["rect", { x: 10.4, y: 5.6, width: 9.8, height: 5.6, rx: 2.8, fill: 0 }],
    ],
  },
  people: {
    colors: [["#9FC4D5", "#488EAE"], ["#2F7FA3", "#9BC2D3"]],
    shapes: [
      ["circle", { cx: 21.8, cy: 11.8, r: 3.4, fill: 0 }],
      ["path", { d: "M19.8 17.7C24.2 16.6 27.2 19.4 27.2 23.4C27.2 24.4 26.6 25 25.6 25H21.6C21.8 21.8 21.2 19.6 19.8 17.7Z", fill: 0 }],
      ["circle", { cx: 12.2, cy: 11.2, r: 4.4, fill: 1 }],
      ["path", { d: "M5 24.4C5 20 8.2 17.4 12.2 17.4S19.4 20 19.4 24.4C19.4 25.5 18.8 26.2 17.6 26.2H6.8C5.6 26.2 5 25.5 5 24.4Z", fill: 1 }],
    ],
  },
  plugins: {
    colors: [["#AD7700", "#DAC088"], ["#DCC38D", "#BB8C26"]],
    shapes: [
      ["path", { d: "M6.4 16H3.2", transform: "rotate(-45 16 16)", stroke: 0, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M13.4 10.2H12A5.8 5.8 0 0 0 12 21.8H13.4A1.2 1.2 0 0 0 14.6 20.6V11.4A1.2 1.2 0 0 0 13.4 10.2Z", transform: "rotate(-45 16 16)", fill: 0 }],
      ["path", { d: "M14.6 13.5H17.1M14.6 18.5H17.1", transform: "rotate(-45 16 16)", stroke: 0, strokeWidth: 2.1, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M20.8 10.2H21.2A5.8 5.8 0 0 1 21.2 21.8H20.8A1.2 1.2 0 0 1 19.6 20.6V11.4A1.2 1.2 0 0 1 20.8 10.2Z", transform: "rotate(-45 16 16)", fill: 1 }],
      ["path", { d: "M27 16H29", transform: "rotate(-45 16 16)", stroke: 1, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  private: {
    colors: [["#5C6678", "#B1B6BE"], ["#B4B9C1", "#707888"]],
    shapes: [
      ["path", { d: "M6 10.2A3.4 3.4 0 0 1 9.4 6.8H12.7A3.4 3.4 0 0 1 15.3 8L16.4 9.4H22.6A3.4 3.4 0 0 1 26 12.8V14H6Z", fill: 0 }],
      ["path", { d: "M6 14.1C7.82 14.1 9.18 12.3 11 12.3 C12.82 12.3 14.18 14.1 16 14.1 C17.82 14.1 19.18 12.3 21 12.3 C22.82 12.3 24.18 14.1 26 14.1V16.26A7 7 0 0 0 16 25.6H9.8A3.8 3.8 0 0 1 6 21.8Z", fill: 1 }],
      ["rect", { x: 17.7, y: 21, width: 8.6, height: 6.4, rx: 2, fill: 0 }],
      ["path", { d: "M19.7 21.4V19.4A2.3 2.3 0 0 1 24.3 19.4V21.4", stroke: 0, strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  project: {
    colors: [["#DF563F", "#F0AEA3"], ["#F1B1A7", "#E46A56"], ["#FCECEA", "#472724"]],
    shapes: [
      ["path", { d: "M6 10.2A3.4 3.4 0 0 1 9.4 6.8H12.7A3.4 3.4 0 0 1 15.3 8L16.4 9.4H22.6A3.4 3.4 0 0 1 26 12.8V14H6Z", fill: 0 }],
      ["path", { d: "M6 14.1C7.82 14.1 9.18 12.3 11 12.3 C12.82 12.3 14.18 14.1 16 14.1 C17.82 14.1 19.18 12.3 21 12.3 C22.82 12.3 24.18 14.1 26 14.1V16.26A7 7 0 0 0 16 25.6H9.8A3.8 3.8 0 0 1 6 21.8Z", fill: 1 }],
      ["circle", { cx: 22, cy: 22, r: 5.4, fill: 0 }],
      ["path", { d: "M19.6 22.2L21.3 23.9L24.5 20.4", stroke: 2, strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  repo: {
    colors: [["#39404D", "#A0A3AA"], ["#A4A7AD", "#747A86"]],
    shapes: [
      ["path", { d: "M6 10.2A3.4 3.4 0 0 1 9.4 6.8H12.7A3.4 3.4 0 0 1 15.3 8L16.4 9.4H22.6A3.4 3.4 0 0 1 26 12.8V14H6Z", fill: 0 }],
      ["path", { d: "M6 14.1C7.82 14.1 9.18 12.3 11 12.3 C12.82 12.3 14.18 14.1 16 14.1 C17.82 14.1 19.18 12.3 21 12.3 C22.82 12.3 24.18 14.1 26 14.1V16.26A7 7 0 0 0 16 25.6H9.8A3.8 3.8 0 0 1 6 21.8Z", fill: 1 }],
      ["path", { d: "M19.4 19V25.6M25 20.8C25 23.6 21.4 22.4 19.4 24.6", stroke: 0, strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["circle", { cx: 19.4, cy: 18.6, r: 2, fill: 0 }],
      ["circle", { cx: 19.4, cy: 25.8, r: 2, fill: 0 }],
      ["circle", { cx: 25, cy: 20.2, r: 2, fill: 0 }],
    ],
  },
  rocket: {
    colors: [["#BCABEC", "#7F5EDB"], ["#6D48D6", "#B9A7EB"], ["#EFEBFA", "#2C2448"]],
    shapes: [
      ["path", { d: "M9.4 16.4L7 19V22L9.4 21Z", transform: "rotate(45 16 16)", fill: 0, stroke: 0, strokeWidth: 1.8, strokeLinejoin: "round" }],
      ["path", { d: "M22.6 16.4L25 19V22L22.6 21Z", transform: "rotate(45 16 16)", fill: 0, stroke: 0, strokeWidth: 1.8, strokeLinejoin: "round" }],
      ["path", { d: "M14.4 23.4H17.6L16 26.4Z", transform: "rotate(45 16 16)", fill: 0, stroke: 0, strokeWidth: 1.8, strokeLinejoin: "round" }],
      ["path", { d: "M16 3.4C19.6 6.4 21 10 21 14V19.6A1.6 1.6 0 0 1 19.4 21.2H12.6A1.6 1.6 0 0 1 11 19.6V14C11 10 12.4 6.4 16 3.4Z", transform: "rotate(45 16 16)", fill: 1 }],
      ["circle", { cx: 16, cy: 12.6, r: 2.3, transform: "rotate(45 16 16)", fill: 2 }],
    ],
  },
  routines: {
    colors: [["#EBB593", "#D97230"], ["#D45F14", "#EAB28E"]],
    shapes: [
      ["path", { d: "M25.2 16A9.2 9.2 0 1 1 20.2 7.8", stroke: 0, strokeWidth: 2.8, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M19.4 4.7L25 8.6L18.9 11.4Z", fill: 0, stroke: 0, strokeWidth: 1.4, strokeLinejoin: "round" }],
      ["path", { d: "M13.7 12.3L20 16.2L13.7 20.1Z", fill: 1, stroke: 1, strokeWidth: 2.6, strokeLinejoin: "round" }],
    ],
  },
  secret: {
    colors: [["#DCC38D", "#BB8C26"], ["#AD7700", "#DAC088"]],
    shapes: [
      ["path", { d: "M16 16H26.4M22.6 16V19.4", transform: "rotate(-45 16 16)", stroke: 0, strokeWidth: 2.7, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["circle", { cx: 10.6, cy: 16, r: 4.4, transform: "rotate(-45 16 16)", stroke: 1, strokeWidth: 3.2 }],
    ],
  },
  shared: {
    colors: [["#2E8A5C", "#9BC7B1"], ["#9FC9B4", "#479870"]],
    shapes: [
      ["path", { d: "M6 10.2A3.4 3.4 0 0 1 9.4 6.8H12.7A3.4 3.4 0 0 1 15.3 8L16.4 9.4H22.6A3.4 3.4 0 0 1 26 12.8V14H6Z", fill: 0 }],
      ["path", { d: "M6 14.1C7.82 14.1 9.18 12.3 11 12.3 C12.82 12.3 14.18 14.1 16 14.1 C17.82 14.1 19.18 12.3 21 12.3 C22.82 12.3 24.18 14.1 26 14.1V16.26A7 7 0 0 0 16 25.6H9.8A3.8 3.8 0 0 1 6 21.8Z", fill: 1 }],
      ["circle", { cx: 22, cy: 19.2, r: 2.6, fill: 0 }],
      ["path", { d: "M17 26.2C17 24.1 19 22.9 22 22.9S27 24.1 27 26.2A1.1 1.1 0 0 1 25.9 27.3H18.1A1.1 1.1 0 0 1 17 26.2Z", fill: 0 }],
    ],
  },
  sheets: {
    colors: [["#A6CF9E", "#55A345"], ["#3D952B", "#A2CD9A"], ["#EAF3E8", "#20361F"]],
    shapes: [
      ["rect", { x: 6, y: 6, width: 20, height: 20, rx: 4.8, fill: 0 }],
      ["path", { d: "M10.8 6H21.2A4.8 4.8 0 0 1 26 10.8V12.4H12.6V26H10.8A4.8 4.8 0 0 1 6 21.2V10.8A4.8 4.8 0 0 1 10.8 6Z", fill: 1 }],
      ["path", { d: "M6 12.4H26M6 19.2H26M12.6 6V26M19.3 12.4V26", stroke: 2, strokeWidth: 1.5 }],
    ],
  },
  shell: {
    colors: [["#C95A78", "#E5B0BE"], ["#F9EDF0", "#422831"], ["#E6B3C1", "#CF6E88"]],
    shapes: [
      ["path", { d: "M13.2 23.2L6.4 16.8C4.4 10.8 9.4 5.8 16 5.8S27.6 10.8 25.6 16.8L18.8 23.2Z", fill: 0 }],
      ["path", { d: "M16 20.4V10.4M13.6 19.4L10.2 12.4M18.4 19.4L21.8 12.4", stroke: 1, strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["rect", { x: 12, y: 23, width: 8, height: 3.6, rx: 1.8, fill: 2 }],
    ],
  },
  sign: {
    colors: [["#A4A9D9", "#6C75CB"], ["#3A45AC", "#A0A6D7"], ["#E9EBF6", "#1F233E"]],
    shapes: [
      ["path", { d: "M12.4 25.8C13.64 25.8 14.56 23.4 15.8 23.4 C17.04 23.4 17.96 25.8 19.2 25.8 C20.44 25.8 21.36 23.4 22.6 23.4 C23.84 23.4 24.76 25.8 26 25.8", stroke: 0, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M16 24.4C12.6 20.2 11 17.2 11 13.8L12.5 8.4H19.5L21 13.8C21 17.2 19.4 20.2 16 24.4Z", transform: "rotate(45 16 13.6)", fill: 1 }],
      ["path", { d: "M16 23V15.4", transform: "rotate(45 16 13.6)", stroke: 2, strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["circle", { cx: 16, cy: 14.4, r: 1.6, transform: "rotate(45 16 13.6)", fill: 2 }],
      ["rect", { x: 12.3, y: 3.6, width: 7.4, height: 3.4, rx: 1.3, transform: "rotate(45 16 13.6)", fill: 0 }],
    ],
  },
  skill: {
    colors: [["#4B57C4", "#A9AEE3"], ["#ACB2E4", "#616BCB"]],
    shapes: [
      ["path", { d: "M5.4 9.6C5.4 8.7 5.9 8.1 6.7 7.9C9.6 7.2 12.6 7.6 15.1 9.4V25.4C12.8 23.8 9.8 23.4 6.9 24.1C6.1 24.3 5.4 23.7 5.4 22.9Z", fill: 0 }],
      ["path", { d: "M26.6 9.6C26.6 8.7 26.1 8.1 25.3 7.9C22.4 7.2 19.4 7.6 16.9 9.4V25.4C19.2 23.8 22.2 23.4 25.1 24.1C25.9 24.3 26.6 23.7 26.6 22.9Z", fill: 1 }],
    ],
  },
  slides: {
    colors: [["#ECC78E", "#DB9527"], ["#D28300", "#EBC589"], ["#FAF2E4", "#453217"]],
    shapes: [
      ["path", { d: "M16 20V22.6M16 22.6L11.4 26.4M16 22.6L20.6 26.4", stroke: 0, strokeWidth: 2.3, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["rect", { x: 5, y: 5.6, width: 22, height: 15.4, rx: 4, fill: 1 }],
      ["path", { d: "M10.4 10.4H15.4", stroke: 2, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M10.4 14.1C12.44 14.1 13.96 16.3 16 16.3 C18.04 16.3 19.56 14.1 21.6 14.1", stroke: 2, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  sun: {
    colors: [["#DB8A0B", "#EEC78A"], ["#EEC98F", "#DF9828"]],
    shapes: [
      ["path", { d: "M8.4 18.8A7.6 7.6 0 0 1 23.6 18.8Z", fill: 0 }],
      ["path", { d: "M16 5.6V7.2M7 9.4L8.1 10.5M25 9.4L23.9 10.5", stroke: 1, strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M6.6 22.4C8.31 22.4 9.59 24.4 11.3 24.4 C13.01 24.4 14.29 22.4 16 22.4 C17.71 22.4 18.99 24.4 20.7 24.4 C22.41 24.4 23.69 22.4 25.4 22.4", stroke: 1, strokeWidth: 2.6, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  support: {
    colors: [["#DB5230", "#EEAC9C"], ["#EEAFA0", "#DF6749"]],
    shapes: [
      ["circle", { cx: 16, cy: 16, r: 7.6, stroke: 0, strokeWidth: 5.6 }],
      ["path", { d: "M22.58 19.8A7.6 7.6 0 0 1 19.8 22.58", stroke: 1, strokeWidth: 5.6 }],
      ["path", { d: "M12.2 22.58A7.6 7.6 0 0 1 9.42 19.8", stroke: 1, strokeWidth: 5.6 }],
      ["path", { d: "M9.42 12.2A7.6 7.6 0 0 1 12.2 9.42", stroke: 1, strokeWidth: 5.6 }],
      ["path", { d: "M19.8 9.42A7.6 7.6 0 0 1 22.58 12.2", stroke: 1, strokeWidth: 5.6 }],
    ],
  },
  target: {
    colors: [["#E8A4AE", "#D25263"], ["#CC3A4E", "#E7A0AA"]],
    shapes: [
      ["circle", { cx: 14.8, cy: 17.2, r: 7.6, stroke: 0, strokeWidth: 2.8 }],
      ["circle", { cx: 14.8, cy: 17.2, r: 3, fill: 1 }],
      ["path", { d: "M14.8 17.2L23 9", stroke: 1, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M22.2 6L22.6 9.4L26 9.8L23.8 12L20.6 11.4L20 8.2Z", fill: 1, stroke: 1, strokeWidth: 1, strokeLinejoin: "round" }],
    ],
  },
  tasks: {
    colors: [["#278550", "#97C4AB"], ["#9CC7AF", "#419465"], ["#E7F2EC", "#1B3228"]],
    shapes: [
      ["rect", { x: 6, y: 6, width: 10.2, height: 20, rx: 3.2, fill: 0 }],
      ["rect", { x: 17.8, y: 6, width: 8.2, height: 10.6, rx: 3, fill: 1 }],
      ["rect", { x: 17.8, y: 18.2, width: 8.2, height: 7.8, rx: 3, fill: 1 }],
      ["path", { d: "M8.5 16.2L10.5 18.2L14 14.1", stroke: 2, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  template: {
    colors: [["#1E8A78", "#93C7BE"], ["#98C9C1", "#399888"]],
    shapes: [
      ["rect", { x: 5.8, y: 5.8, width: 20.4, height: 7, rx: 2.8, fill: 0 }],
      ["rect", { x: 5.8, y: 14.6, width: 11.6, height: 11.6, rx: 2.8, fill: 1 }],
      ["rect", { x: 19.2, y: 14.6, width: 7, height: 11.6, rx: 2.6, fill: 1 }],
    ],
  },
  trash: {
    colors: [["#667085", "#B6BAC4"], ["#B9BDC7", "#788194"]],
    shapes: [
      ["path", { d: "M6.8 10H25.2", stroke: 0, strokeWidth: 2.8, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M13.4 9V8A1.6 1.6 0 0 1 15 6.4H17A1.6 1.6 0 0 1 18.6 8V9", stroke: 0, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M8.4 13H23.6L22.7 23.2A3.4 3.4 0 0 1 19.3 26.4H12.7A3.4 3.4 0 0 1 9.3 23.2Z", fill: 1 }],
      ["path", { d: "M13.6 16.8V22.2M18.4 16.8V22.2", stroke: 0, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  trophy: {
    colors: [["#DCC38D", "#BB8C26"], ["#AD7700", "#DAC088"]],
    shapes: [
      ["path", { d: "M9.2 9H6.8V10.2A4 4 0 0 0 10.6 14.2M22.8 9H25.2V10.2A4 4 0 0 1 21.4 14.2", stroke: 0, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M9.6 7.2A1.6 1.6 0 0 1 11.2 5.6H20.8A1.6 1.6 0 0 1 22.4 7.2V13.2A6.4 6.4 0 0 1 9.6 13.2Z", fill: 1 }],
      ["path", { d: "M16 19V22", stroke: 1, strokeWidth: 2.8, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["rect", { x: 10.2, y: 22.8, width: 11.6, height: 3.6, rx: 1.7, fill: 0 }],
    ],
  },
  video: {
    colors: [["#8A46CF", "#C7A6E8"], ["#F2EBFA", "#332346"], ["#C9AAE9", "#985CD5"]],
    shapes: [
      ["rect", { x: 5.2, y: 7, width: 21.6, height: 18, rx: 4.8, fill: 0 }],
      ["path", { d: "M14 11.6L19 14.4L14 17.2Z", fill: 1, stroke: 1, strokeWidth: 1.9, strokeLinejoin: "round" }],
      ["rect", { x: 9, y: 20.2, width: 14, height: 2.2, rx: 1.1, fill: 2 }],
    ],
  },
  whiteboards: {
    colors: [["#D1A7E4", "#A656CB"], ["#9A3FC4", "#CFA3E3"], ["#F4EAF9", "#362144"]],
    shapes: [
      ["path", { d: "M13.01 9.3L13.05 9.05L13.09 8.8L13.13 8.54L13.17 8.29L13.21 8.03L13.25 7.78L13.31 7.54L13.36 7.29L13.46 7.06L13.56 6.83L13.69 6.61L13.82 6.4L13.98 6.21L14.14 6.02L14.34 5.86L14.53 5.69L14.74 5.56L14.95 5.43L15.19 5.33L15.42 5.24L15.66 5.18L15.91 5.12L16.16 5.1L16.41 5.08L16.66 5.1L16.91 5.12L17.16 5.16L17.42 5.2L17.67 5.24L17.92 5.28L18.18 5.32L18.43 5.36L18.69 5.4L18.94 5.44L19.19 5.48L19.45 5.52L19.7 5.56L19.96 5.6L20.21 5.64L20.46 5.68L20.72 5.72L20.97 5.76L21.23 5.8L21.48 5.84L21.73 5.88L21.99 5.93L22.24 5.97L22.5 6.01L22.75 6.05L23 6.09L23.26 6.13L23.51 6.17L23.77 6.21L24.02 6.25L24.26 6.31L24.51 6.36L24.74 6.46L24.97 6.56L25.19 6.69L25.4 6.82L25.59 6.98L25.78 7.14L25.94 7.34L26.11 7.53L26.24 7.74L26.37 7.95L26.47 8.19L26.56 8.42L26.62 8.66L26.68 8.91L26.7 9.16L26.72 9.41L26.7 9.66L26.68 9.91L26.64 10.16L26.6 10.42L26.56 10.67L26.52 10.92L26.48 11.18L26.44 11.43L26.4 11.69L26.36 11.94L26.32 12.19L26.28 12.45L26.24 12.7L26.2 12.96L26.16 13.21L26.12 13.46L26.08 13.72L26.04 13.97L26 14.23L25.96 14.48L25.92 14.73L25.87 14.99L25.83 15.24L25.79 15.5L25.75 15.75L25.71 16L25.67 16.26L25.63 16.51L25.59 16.77L25.55 17.02L25.49 17.26L25.44 17.51L25.34 17.74L25.24 17.97L25.11 18.19L24.98 18.4L24.82 18.59L24.66 18.78L24.46 18.94L24.27 19.11L24.06 19.24L23.85 19.37L23.61 19.47L23.38 19.56L23.14 19.62L22.89 19.68L22.64 19.7L22.39 19.72L22.18 19.66L22.16 19.41L22.13 19.15L22.11 18.9L22.09 18.65L22.07 18.39L22.04 18.14L22.02 17.88L22 17.63L21.98 17.38L21.96 17.12L21.93 16.87L21.91 16.62L21.89 16.36L21.87 16.11L21.85 15.86L21.82 15.6L21.8 15.35L21.78 15.1L21.76 14.84L21.73 14.59L21.71 14.33L21.69 14.08L21.67 13.83L21.65 13.57L21.62 13.32L21.6 13.07L21.54 12.73L21.49 12.39L21.38 12.06L21.27 11.73L21.11 11.42L20.95 11.12L20.74 10.84L20.54 10.56L20.29 10.32L20.05 10.08L19.77 9.88L19.48 9.68L19.18 9.52L18.87 9.37L18.54 9.27L18.21 9.16L17.87 9.11L17.52 9.06L17.18 9.06L16.83 9.07L16.58 9.09L16.33 9.11L16.07 9.13L15.82 9.16L15.57 9.18L15.31 9.2L15.06 9.22L14.81 9.24L14.55 9.27L14.3 9.29L14.05 9.31L13.79 9.33L13.54 9.36L13.28 9.38L13.03 9.4Z", fill: 0 }],
      ["rect", { x: 6.4, y: 11, width: 14, height: 14, rx: 2.8, transform: "rotate(-5 13.4 18)", fill: 1 }],
      ["path", { d: "M8.6 16.45C10.2 16.45 11.4 18.75 13 18.75 C14.6 18.75 15.8 16.45 17.4 16.45", transform: "rotate(-5 13.4 18)", stroke: 2, strokeWidth: 2.1, strokeLinecap: "round", strokeLinejoin: "round" }],
      ["path", { d: "M8.6 21.4H13", transform: "rotate(-5 13.4 18)", stroke: 2, strokeWidth: 2.1, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
  zip: {
    colors: [["#94702C", "#CCBA9A"], ["#CEBD9E", "#A18145"]],
    shapes: [
      ["rect", { x: 5.4, y: 6.6, width: 21.2, height: 6.2, rx: 2.2, fill: 0 }],
      ["path", { d: "M7.2 14.6H24.8V22A3.8 3.8 0 0 1 21 25.8H11A3.8 3.8 0 0 1 7.2 22Z", fill: 1 }],
      ["path", { d: "M13.4 18.6H18.6", stroke: 0, strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round" }],
    ],
  },
} satisfies Record<string, ColorIconDrawing>

export type ColorIconName = keyof typeof drawings

export const COLOR_ICONS: Readonly<Record<ColorIconName, ColorIconDrawing>> = drawings
export const COLOR_ICON_NAMES = Object.keys(drawings) as ColorIconName[]
