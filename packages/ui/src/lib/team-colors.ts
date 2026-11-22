/**
 * The six team colours (docs/design.md). Each team folder shows a small rounded square
 * filled with its gradient and a white icon; saffron takes an ink icon, because white on
 * yellow fails contrast. The same gradients are CSS variables in globals.css
 * (`--team-indigo` and so on).
 */

export const TEAM_COLORS = ["indigo", "violet", "magenta", "red", "orange", "saffron"] as const

export type TeamColor = (typeof TEAM_COLORS)[number]

export interface TeamGradient {
  key: TeamColor
  /** Sentence-case name for pickers. */
  label: string
  from: string
  to: string
  /** `linear-gradient(in oklab 135deg, from, to)`, ready for `background-image`. */
  gradient: string
  /** CSS variable holding the same gradient, for `bg-(image:--team-indigo)`. */
  cssVar: `--team-${TeamColor}`
  /** Icon and text colour on the gradient. */
  foreground: string
}

function team(key: TeamColor, label: string, from: string, to: string, foreground = "#FFFFFF"): TeamGradient {
  return {
    key,
    label,
    from,
    to,
    gradient: `linear-gradient(in oklab 135deg, ${from}, ${to})`,
    cssVar: `--team-${key}`,
    foreground,
  }
}

export const teamGradients: Record<TeamColor, TeamGradient> = {
  indigo: team("indigo", "Indigo", "#4A12E0", "#6A22EC"),
  violet: team("violet", "Violet", "#8A24E6", "#B01ED0"),
  magenta: team("magenta", "Magenta", "#D81FB0", "#FF2E8A"),
  red: team("red", "Red", "#FF3A64", "#FF4A2A"),
  orange: team("orange", "Orange", "#FF7A30", "#FF9636"),
  saffron: team("saffron", "Saffron", "#FFC23D", "#FFD24D", "#0E0F12"),
}

export function isTeamColor(value: unknown): value is TeamColor {
  return typeof value === "string" && (TEAM_COLORS as readonly string[]).includes(value)
}

/** The gradient for a team colour; unknown or missing colours fall back to indigo. */
export function teamGradient(color: string | null | undefined): TeamGradient {
  return isTeamColor(color) ? teamGradients[color] : teamGradients.indigo
}
