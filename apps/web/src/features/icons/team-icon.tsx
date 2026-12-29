import type { ReactElement } from "react";
import type { Team } from "@/lib/api/types";
import { IconPicker } from "./icon-picker";
import { useSetTeamIcon } from "./queries";

/*
 * A teamspace's own icon (contracts/icons-and-design-links.md, "Teamspaces"): the same picker as
 * any item, kept on the team (`customIcon`). Anyone who can open the teamspace may change it.
 */

type TeamLike = Pick<Team, "id" | "name" | "color"> & Partial<Pick<Team, "icon" | "customIcon" | "isGeneral">>;

/** The icon picker for a teamspace, on `trigger`. */
export function TeamIconPicker({ team, trigger, align = "start" }: { team: TeamLike; trigger: ReactElement; align?: "start" | "center" | "end" }) {
  const set = useSetTeamIcon();
  return <IconPicker folder value={team.customIcon ?? null} align={align} onPick={(icon) => set.mutate({ teamId: team.id, icon })} trigger={trigger} />;
}
