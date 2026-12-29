/**
 * The six team colors. The API keeps one with each team folder, which gives the folder its look
 * when nothing else does (apps/web/src/features/icons/team-look.ts).
 */
export const TEAM_COLORS = ["indigo", "violet", "magenta", "red", "orange", "saffron"] as const

export type TeamColor = (typeof TEAM_COLORS)[number]
