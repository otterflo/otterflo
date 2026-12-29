import * as React from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { teamLook, teamVars, type IconTeam } from "@/features/icons/team-look";

/*
 * What the shared parts' gallery tells: one morning at Acme, whose web app keeps a business's
 * customers in one place. Made-up people, files and customers, and a clock that stands still.
 */

/** Every time here is told from this moment: Monday, December 28, 2026, 9:02 AM, wherever you are. */
export const NOW = new Date(2026, 11, 28, 9, 2);

/** A moment in that December, on the same clock. */
export const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

const TEAMS = {
  General: { isGeneral: true, color: "indigo" },
  Sales: { icon: "chart", color: "red" },
  "Customer Success": { icon: "support", color: "indigo" },
  Development: { icon: "code", color: "violet" },
  Marketing: { icon: "megaphone", color: "magenta" },
} as const satisfies Record<string, IconTeam>;

export type TeamName = keyof typeof TEAMS;

/** A team folder's icon and colors, as the app gets them from the team. */
export function teamOf(name: TeamName, size = 16): { icon: React.ReactNode; vars: React.CSSProperties } {
  const look = teamLook(TEAMS[name]);
  return { icon: look.icon ? <ColorIcon name={look.icon} size={size} /> : null, vars: teamVars(look) };
}

/**
 * A link, as the app passes its router's: ⌘-click and a middle click open a new tab. A plain click
 * stays here, so trying a row doesn't leave the page.
 */
export function Place({ onClick, ...props }: React.ComponentProps<"a">) {
  return (
    <a
      href="/dev/parts"
      onClick={(event) => {
        onClick?.(event);
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey) event.preventDefault();
      }}
      {...props}
    />
  );
}
