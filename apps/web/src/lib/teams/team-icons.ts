import {
  Briefcase01Icon,
  ChartIncreaseIcon,
  CustomerService01Icon,
  Home01Icon,
  LayoutTwoRowIcon,
  LegalDocument01Icon,
  Megaphone01Icon,
  Money03Icon,
  PaintBoardIcon,
  SourceCodeIcon,
  UserGroupIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";

/*
 * A team's icon, by the name the API keeps for it (Team `icon`, contracts/product-api.md):
 * `home`, `megaphone`, `chart` and so on, drawn with the marks of the Paper boards. The API
 * picks one for every team, so nothing here guesses from the team's name.
 */

const TEAM_ICONS = new Map<string, IconSvgElement>([
  ["home", Home01Icon],
  ["megaphone", Megaphone01Icon],
  ["chart", ChartIncreaseIcon],
  ["code", SourceCodeIcon],
  ["data", LayoutTwoRowIcon],
  ["support", CustomerService01Icon],
  ["design", PaintBoardIcon],
  ["money", Money03Icon],
  ["legal", LegalDocument01Icon],
  ["briefcase", Briefcase01Icon],
  ["people", UserGroupIcon],
]);

/** The team's icon. An icon this app doesn't draw yet is the people icon; General without one is the house. */
export function teamIconFor(team: { icon?: string | null; isGeneral?: boolean } | null | undefined): IconSvgElement {
  const icon = team?.icon ? TEAM_ICONS.get(team.icon) : undefined;
  return icon ?? (team?.isGeneral ? Home01Icon : UserGroupIcon);
}
