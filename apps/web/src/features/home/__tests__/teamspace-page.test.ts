import { describe, expect, it } from "vitest";
import type { Member } from "@/lib/api/types";
import { teamCountsLine, teamMembers } from "../teamspace-page";

const member = (userId: string, teamIds?: string[]): Member & { teamIds?: string[] } => ({ userId, name: userId, email: `${userId}@acme.example`, image: null, role: "member", ...(teamIds ? { teamIds } : {}) });

describe("a teamspace's header", () => {
  it("lists everyone for General, else the team's members", () => {
    const members = [member("alex", ["t-sales"]), member("sam"), member("dana", ["t-ops"])];
    expect(teamMembers({ id: "t-general", isGeneral: true }, members).map((each) => each.userId)).toEqual(["alex", "sam", "dana"]);
    expect(teamMembers({ id: "t-sales", isGeneral: false }, members).map((each) => each.userId)).toEqual(["alex"]);
  });

  it("counts members, projects and plugins, leaving out what isn't known", () => {
    expect(teamCountsLine({ members: 5, projects: 2, plugins: 3 })).toBe("5 members · 2 projects · 3 plugins");
    expect(teamCountsLine({ members: 1, projects: 1, plugins: null })).toBe("1 member · 1 project");
    expect(teamCountsLine({ members: null, projects: 0, plugins: 0 })).toBe("0 projects · 0 plugins");
  });
});
