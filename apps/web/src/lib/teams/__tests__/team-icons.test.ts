import { ChartIncreaseIcon, Home01Icon, Megaphone01Icon, UserGroupIcon } from "@otterflo/ui/lib/icons";
import { describe, expect, it } from "vitest";
import { teamIconFor } from "../team-icons";

describe("teamIconFor", () => {
  it("draws the icon the API keeps for the team, whatever the team is called", () => {
    expect(teamIconFor({ icon: "megaphone" })).toBe(Megaphone01Icon);
    // A team named Marketing that chose the chart shows the chart: nothing guesses from names.
    expect(teamIconFor({ icon: "chart", ...{ name: "Marketing" } })).toBe(ChartIncreaseIcon);
  });

  it("falls back to people, and to the house for General, when there's no icon it can draw", () => {
    expect(teamIconFor({ icon: "rocket" })).toBe(UserGroupIcon);
    expect(teamIconFor({ icon: null })).toBe(UserGroupIcon);
    expect(teamIconFor({ isGeneral: true })).toBe(Home01Icon);
    expect(teamIconFor(null)).toBe(UserGroupIcon);
  });
});
