import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { teamGradient } from "@otterflo/ui/lib/team-colors"

/*
 * A team folder's square (Paper board 00): its color as a 135° gradient with a white icon.
 * Saffron takes an ink icon. Sizes keep the icon at about 60% with a heavier stroke when small.
 */
const SIZES = {
  12: { box: "size-3 rounded-[3px]", icon: "size-2", stroke: 2.25, letter: "text-[7px] leading-2" },
  14: { box: "size-3.5 rounded-[4px]", icon: "size-[9px]", stroke: 2.25, letter: "text-[8px] leading-[9px]" },
  16: { box: "size-4 rounded-[4px]", icon: "size-2.5", stroke: 2.25, letter: "text-[9px] leading-[10px]" },
  20: { box: "size-5 rounded-[5px]", icon: "size-3", stroke: 2, letter: "text-[11px] leading-3" },
  24: { box: "size-6 rounded-sm", icon: "size-3.5", stroke: 1.75, letter: "text-xs leading-[14px]" },
  /** On first-run cards (W03). */
  28: { box: "size-7 rounded-[7px]", icon: "size-[15px]", stroke: 2, letter: "text-[13px] leading-4" },
  32: { box: "size-8 rounded-md", icon: "size-4.5", stroke: 1.5, letter: "text-sm leading-4" },
  /** A teamspace's page header. */
  48: { box: "size-12 rounded-[10px]", icon: "size-6", stroke: 1.5, letter: "text-[22px] leading-6" },
} as const

type TeamSquareSize = keyof typeof SIZES

function TeamSquare({
  color,
  icon,
  initial,
  size = 16,
  label,
  className,
  style,
  ...props
}: Omit<React.ComponentProps<"span">, "color"> & {
  /** A team color key (`indigo`, `violet`, `magenta`, `red`, `orange`, `saffron`). Unknown keys fall back to indigo. */
  color: string | null | undefined
  /** The team's Hugeicons icon. */
  icon?: IconSvgElement
  /** A letter instead of the icon: the team's initial, its default look (contracts/icons-and-design-links.md). */
  initial?: string
  size?: TeamSquareSize
  /** The team's name, for screen readers. */
  label?: string
}) {
  const team = teamGradient(color)
  const spec = SIZES[size]
  return (
    <span
      data-slot="team-square"
      data-color={team.key}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("inline-flex shrink-0 items-center justify-center", spec.box, className)}
      style={{ backgroundImage: team.gradient, color: team.foreground, ...style }}
      {...props}
    >
      {/* Explicit size and color classes, so rows and menus that style their own icons leave this one alone. */}
      {initial ? (
        <span className={cn("font-bold text-current select-none", spec.letter)}>{initial.charAt(0).toUpperCase()}</span>
      ) : icon ? (
        <HugeiconsIcon icon={icon} strokeWidth={spec.stroke} className={cn("shrink-0 text-current", spec.icon)} />
      ) : null}
    </span>
  )
}

export { TeamSquare }
export type { TeamSquareSize }
