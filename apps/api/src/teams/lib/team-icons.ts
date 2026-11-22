// Team icons: what the square of a team folder shows (the web app draws each one). Framework-free
// with relative imports only, so entity files and Better Auth's config can use it.

export const TEAM_ICONS = ['home', 'megaphone', 'chart', 'code', 'data', 'support', 'design', 'money', 'legal', 'briefcase', 'people'] as const;

export type TeamIcon = (typeof TEAM_ICONS)[number];

/** General's icon. */
export const GENERAL_TEAM_ICON: TeamIcon = 'home';

/** The icon a new team gets from its name, best guess first: Marketing the megaphone, and so on. */
const BY_NAME: Array<[RegExp, TeamIcon]> = [
  [/success|support|service|help/, 'support'],
  [/market|brand|growth|content|social/, 'megaphone'],
  [/sales|revenue|deal|partner/, 'chart'],
  [/dev|eng|code|platform|infra|product/, 'code'],
  [/data|analytic|insight|research/, 'data'],
  [/design|creative|ux|ui\b/, 'design'],
  [/financ|account|billing|money/, 'money'],
  [/legal|compliance|contract/, 'legal'],
  [/ops|operation|business/, 'briefcase'],
];

export function defaultTeamIcon(name: string): TeamIcon {
  const lower = name.toLowerCase();
  return BY_NAME.find(([pattern]) => pattern.test(lower))?.[1] ?? 'people';
}
