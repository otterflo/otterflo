import type { IconSvgElement } from "@otterflo/ui/lib/icons";

/*
 * W118's icons, drawn on the 24 grid in Hugeicons' shapes (the board's own paths), for
 * `HugeiconsIcon`. Start fresh is History's arrow around a spark; the rest are the outlines the
 * confirmation lists what stays and what goes with.
 */

const line = { stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** History's arrow with a spark inside: Start fresh. */
export const StartFreshIcon: IconSvgElement = [
  [
    "path",
    {
      d: "M3.5 14.97C4.72 18.48 8.07 21 12 21C16.97 21 21 16.97 21 12C21 7.03 16.97 3 12 3C8.3 3 4.9 5.68 3.69 8.5M7.5 8.74C7.5 8.74 3.81 9.3 3.25 8.74C2.7 8.18 3.25 4.5 3.25 4.5",
      ...line,
      strokeWidth: "1.6",
      key: "0",
    },
  ],
  ["path", { d: "M12 9L13 11.5L15.5 12L13 12.5L12 15L11 12.5L8.5 12L11 11.5L12 9Z", fill: "currentColor", key: "1" }],
];

export const ChatOutlineIcon: IconSvgElement = [
  [
    "path",
    {
      d: "M21.5 12C21.5 17.25 17.25 21.5 12 21.5C10.37 21.5 8.84 21.09 7.5 20.37C5.63 19.36 4.37 20.3 3.27 20.47C2.93 20.43 2.59 19.85 2.69 19.61C3.13 18.58 3.53 16.64 2.98 15C2.67 14.06 2.5 13.05 2.5 12C2.5 6.75 6.75 2.5 12 2.5C17.25 2.5 21.5 6.75 21.5 12Z",
      ...line,
      strokeWidth: "1.75",
      key: "0",
    },
  ],
];

export const FolderOutlineIcon: IconSvgElement = [
  [
    "path",
    {
      d: "M3 7.5C3 6.12 4.12 5 5.5 5H9.17C9.7 5 10.21 5.21 10.59 5.59L11.91 6.91C12.29 7.29 12.8 7.5 13.33 7.5H18.5C19.88 7.5 21 8.62 21 10V16.5C21 17.88 19.88 19 18.5 19H5.5C4.12 19 3 17.88 3 16.5V7.5Z",
      ...line,
      strokeWidth: "1.75",
      key: "0",
    },
  ],
];

export const BranchOutlineIcon: IconSvgElement = [
  ["circle", { cx: "6", cy: "5.5", r: "2.25", ...line, strokeWidth: "1.75", key: "0" }],
  ["circle", { cx: "6", cy: "18.5", r: "2.25", ...line, strokeWidth: "1.75", key: "1" }],
  ["circle", { cx: "18", cy: "8", r: "2.25", ...line, strokeWidth: "1.75", key: "2" }],
  ["path", { d: "M6 7.75V16.25M18 10.25C18 14 12 13 7.5 16.8", ...line, strokeWidth: "1.75", key: "3" }],
];

export const ToolsOutlineIcon: IconSvgElement = [
  ["path", { d: "M12 2.5L20.5 7.25V16.75L12 21.5L3.5 16.75V7.25L12 2.5Z", ...line, strokeWidth: "1.75", key: "0" }],
];

export const ScratchOutlineIcon: IconSvgElement = [
  [
    "path",
    {
      d: "M13 2.5V9H19.5M20 10.66V14C20 17.77 20 19.66 18.83 20.83C17.66 22 15.77 22 12 22C8.23 22 6.34 22 5.17 20.83C4 19.66 4 17.77 4 14V9.46C4 6.21 4 4.59 4.89 3.49C5.95 2.4 7.5 2 11.46 2C12.5 2 13.5 2.5 14.09 3.09L18.83 7.83C19.6 8.6 20 9.5 20 10.66Z",
      ...line,
      strokeWidth: "1.75",
      key: "0",
    },
  ],
];

/** An arc, as something left running: Open programs. */
export const ProgramsOutlineIcon: IconSvgElement = [
  ["path", { d: "M3.5 14.97C4.72 18.48 8.07 21 12 21C16.97 21 21 16.97 21 12C21 7.03 16.97 3 12 3C8.3 3 4.9 5.68 3.69 8.5", ...line, strokeWidth: "1.75", key: "0" }],
];
