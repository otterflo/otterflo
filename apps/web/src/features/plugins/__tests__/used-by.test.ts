import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import { everyTeamEntry, type UsedByChoice } from "../used-by";

const team = (id: string, name: string, extra: Partial<Team> = {}) => ({ id, name, isGeneral: false, isMember: false, ...extra }) as Team;
const whole = (t: Team): UsedByChoice => ({ teamId: t.id, name: t.name, folder: null, team: t });
const GENERAL = team("t-general", "General", { isGeneral: true });
const STUDIO = team("t-studio", "Studio", { isMember: true });
const FERNWAY = team("t-fernway", "Fernway");
const CHOICES: UsedByChoice[] = [whole(GENERAL), whole(STUDIO), whole(FERNWAY), { teamId: STUDIO.id, name: STUDIO.name, folder: "/Studio/Leads", team: STUDIO }];

describe("a plugin starts on in every team folder (2026-12-21)", () => {
  it("gives owners and admins every team folder, whole", () => {
    expect(everyTeamEntry(CHOICES, true)).toEqual([
      { teamId: "t-general", name: "General", folder: null },
      { teamId: "t-studio", name: "Studio", folder: null },
      { teamId: "t-fernway", name: "Fernway", folder: null },
    ]);
  });

  it("gives a member General and the team folders they are in", () => {
    expect(everyTeamEntry(CHOICES, false).map((entry) => entry.name)).toEqual(["General", "Studio"]);
  });
});
