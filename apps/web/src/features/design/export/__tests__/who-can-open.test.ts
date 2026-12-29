import { describe, expect, it } from "vitest";
import type { SharedByMe, SharedWithMe } from "@/features/files/shares";
import { whoCanOpen } from "../who-can-open";

const person = (userId: string, name: string) => ({ shareId: `s-${userId}`, userId, name, image: null, level: "view" as const, sharedAt: "2026-12-01T10:00:00Z" });
const SAM = person("u-sam", "Sam Taylor");
const DANA = person("u-dana", "Dana Brooks");
const CASEY = person("u-casey", "Casey Reed");
const shared = (nodeId: string, ...people: SharedByMe["people"]): SharedByMe => ({ nodeId, people });

const base = { workspace: "Acme", team: null, isMine: false, within: ["design", "folder", "private"], mine: [], withMe: [] };

describe("who can open a design", () => {
  it("is everyone in the workspace for General, and a team's people with their number", () => {
    expect(whoCanOpen({ ...base, team: { name: "General", isGeneral: true, memberCount: 9 } })).toEqual({ words: "Everyone in Acme", count: null });
    expect(whoCanOpen({ ...base, team: { name: "Marketing", memberCount: 4 } })).toEqual({ words: "People who can open Marketing", count: "4 people" });
    expect(whoCanOpen({ ...base, team: { name: "Sales", memberCount: 1 } })?.count).toBe("1 person");
  });

  it("is only the person for one in their Private that they didn't share", () => {
    expect(whoCanOpen({ ...base, isMine: true, mine: [shared("another", SAM)] })?.words).toBe("Only you");
  });

  it("names who they shared it with, also when they shared a folder around it", () => {
    expect(whoCanOpen({ ...base, isMine: true, mine: [shared("folder", SAM)] })?.words).toBe("You and Sam Taylor");
    expect(whoCanOpen({ ...base, isMine: true, mine: [shared("design", SAM), shared("folder", SAM, DANA)] })?.words).toBe("You, Sam Taylor and Dana Brooks");
    expect(whoCanOpen({ ...base, isMine: true, mine: [shared("design", SAM, DANA, CASEY)] })?.words).toBe("You, Sam Taylor and 2 others");
  });

  it("says nothing while it isn't known yet", () => {
    expect(whoCanOpen({ ...base, isMine: true, mine: undefined })).toBeNull();
    expect(whoCanOpen({ ...base, withMe: undefined })).toBeNull();
  });

  it("names who shared it with them", () => {
    const item = { nodeId: "design", sharedBy: { userId: "u-sam", name: "Sam Taylor", image: null } } as SharedWithMe;
    expect(whoCanOpen({ ...base, withMe: [item] })?.words).toBe("Sam Taylor and the people they shared it with");
  });
});
