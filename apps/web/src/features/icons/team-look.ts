import type { CSSProperties } from "react";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { lightDark, type ColorPair } from "@otterflo/ui/lib/color-pair";
import type { Team } from "@/lib/api/types";
import type { IconColorKey } from "./icon-set";
import { parseIcon } from "./icon-value";

/*
 * How a team folder looks: its icon, the faint color of the box around its rows, and the color of
 * a selected row in that box.
 *
 * It goes by what the team is, which the API keeps as the team's `icon`, so Marketing is the same
 * in every workspace. A team the API has no icon for goes by its stored color, so that two of them
 * still differ. An icon someone picked always wins, and the box takes that icon's color.
 *
 * A selected row is its box's color a step stronger: about twice as far from white in light, and
 * half as bright again in dark, but never so bright that quiet text on it falls under 4.5:1.
 */

/** What a team folder's look goes by. */
export interface IconTeam {
  icon?: string | null;
  customIcon?: string | null;
  isGeneral?: boolean;
  color: Team["color"];
}

/** The ground of a team folder's rows and of its selected row, each for light and for dark. */
export interface TeamColors {
  box: ColorPair;
  selected: ColorPair;
}

export interface TeamLook extends TeamColors {
  /** The icon to draw, or null when someone picked one: `TeamFolderSquare` draws that as picked. */
  icon: ColorIconName | null;
}

type OwnLook = TeamColors & { icon: ColorIconName };

const GENERAL: OwnLook = { icon: "pebbles", box: ["#F8EFE2", "#372E20"], selected: ["#ECDDC3", "#52452E"] };

const BY_ICON: ReadonlyMap<string, OwnLook> = new Map([
  ["home", GENERAL],
  ["chart", { icon: "target", box: ["#FCEAED", "#3D292A"], selected: ["#F7D3D9", "#5C3A3E"] }],
  ["support", { icon: "boat", box: ["#E1F1F4", "#1F3337"], selected: ["#C3E2E8", "#2E4B52"] }],
  ["code", { icon: "rocket", box: ["#EEE9FB", "#302D3C"], selected: ["#DCD3F7", "#453F5C"] }],
  ["megaphone", { icon: "marketing", box: ["#FAE9F3", "#392A36"], selected: ["#F2CFE3", "#563F50"] }],
  ["data", { icon: "lighthouse", box: ["#E4F1F3", "#253336"], selected: ["#C6E2E6", "#364A4F"] }],
  ["design", { icon: "shell", box: ["#F9EDF0", "#3D2E32"], selected: ["#F2D9E0", "#564147"] }],
  ["money", { icon: "buildings", box: ["#F3EDE9", "#362E2A"], selected: ["#E6D9D1", "#50443E"] }],
  ["legal", { icon: "columns", box: ["#F9E7F2", "#3C2835"], selected: ["#F2CDE4", "#5A3C50"] }],
  ["briefcase", { icon: "flag", box: ["#FAECE6", "#3E2E26"], selected: ["#F5D7CB", "#584136"] }],
]);

/** For `people`, which is any other name, and for an icon this app doesn't know. */
const BY_COLOR: Readonly<Record<IconTeam["color"], OwnLook>> = {
  indigo: { icon: "mountain", box: ["#EBEEF5", "#2C3039"], selected: ["#D5DBEA", "#404653"] },
  violet: { icon: "leaf", box: ["#EBF3E8", "#2D3528"], selected: ["#D5E6CF", "#3F4A38"] },
  magenta: { icon: "globe", box: ["#FAEAF0", "#3E2B32"], selected: ["#F5D3E0", "#5A3E49"] },
  red: { icon: "flame", box: ["#FBEAE7", "#3F2C28"], selected: ["#F7D3CD", "#5C403A"] },
  orange: { icon: "cup", box: ["#F3EDE9", "#362E2A"], selected: ["#E6D9D1", "#50443E"] },
  saffron: { icon: "trophy", box: ["#F7F1E4", "#3A3324"], selected: ["#EEE2C6", "#4F4531"] },
};

/** The box for each color of a picked icon. Navy is drawn in the text's color in dark, so it takes indigo's box. */
const BY_PICKED_COLOR: Readonly<Record<IconColorKey, TeamColors>> = {
  navy: { box: BY_COLOR.indigo.box, selected: BY_COLOR.indigo.selected },
  blue: { box: ["#E5EDFC", "#262E41"], selected: ["#C8D9F9", "#394562"] },
  teal: { box: ["#E5F0EF", "#253231"], selected: ["#C8E0DD", "#374A49"] },
  red: { box: ["#FCEBEB", "#412C2D"], selected: ["#F9D5D5", "#5D3F40"] },
  orange: { box: ["#F9EDE5", "#3D2E26"], selected: ["#F2D9C8", "#584237"] },
  pink: { box: ["#FDEAF1", "#412B34"], selected: ["#FBD3E2", "#5D3D4A"] },
  amber: { box: ["#F5EFE4", "#393124"], selected: ["#EADDC6", "#504533"] },
  gray: { box: ["#EFF0F2", "#313335"], selected: ["#DDE0E4", "#44474A"] },
};

/** A team folder's look without the icon someone may have picked for it. */
export function ownTeamLook(team: IconTeam | null | undefined): OwnLook {
  if (team?.isGeneral) return GENERAL;
  return BY_ICON.get(team?.icon ?? "") ?? BY_COLOR[team?.color ?? "indigo"] ?? BY_COLOR.indigo;
}

/** A team folder's icon and colors. An emoji or an uploaded picture has no color to go by, so the box stays the team's own. */
export function teamLook(team: IconTeam | null | undefined): TeamLook {
  const own = ownTeamLook(team);
  const picked = parseIcon(team?.customIcon);
  if (!picked) return own;
  return { ...(picked.kind === "icon" ? BY_PICKED_COLOR[picked.color] : own), icon: null };
}

/**
 * The colors as CSS variables for the box and the rows in it, right in light and in dark:
 * `<div style={teamVars(teamLook(team))} className="bg-(--team-box)">`, and `bg-(--team-selected)`
 * on a row that is selected or under the pointer.
 */
export function teamVars({ box, selected }: TeamColors): CSSProperties {
  return { "--team-box": lightDark(box), "--team-selected": lightDark(selected) } as CSSProperties;
}
