/** Team colours. The web app maps each to a gradient square (packages/ui `team-colors`). */
export const TEAM_COLORS = ['indigo', 'violet', 'magenta', 'red', 'orange', 'saffron'] as const;

export type TeamColor = (typeof TEAM_COLORS)[number];

/** The team every member of a workspace belongs to. */
export const GENERAL_TEAM_NAME = 'General';
export const GENERAL_TEAM_COLOR: TeamColor = 'saffron';
