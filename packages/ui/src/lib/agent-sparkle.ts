import type { IconSvgElement } from "@hugeicons/react"

/*
 * The agent mark (docs/design.md, "Agents"): a four-point star, drawn in the primary. It stands
 * for an agent everywhere (tiles, the margin of a change waiting for Keep or Rewind, chips, menu
 * rows), never a robot and no longer the wand. Hugeicons' shape, so `HugeiconsIcon` draws it
 * like any other icon: `<HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} />`.
 */

/** The star's outline on the 24 grid, centered, about 18 units across. */
export const AGENT_SPARKLE_PATH = "M12 2.9l2.34 6.76L21.1 12l-6.76 2.34L12 21.1l-2.34-6.76L2.9 12l6.76-2.34z"

export const AgentSparkleIcon: IconSvgElement = [
  ["path", { d: AGENT_SPARKLE_PATH, stroke: "currentColor", strokeLinejoin: "round", key: "0" }],
]

