import { describe, expect, it } from "vitest";
import { isForEveryone, ownerChangeLines, sharingState, teamWords, usedByWords } from "../sharing";
import type { OwnerChangePreview, UsedByEntry } from "../types";

const shared = { owner: { kind: "workspace" as const }, createdBy: { userId: "dana", name: "Dana Brooks" }, status: "connected" as const };
const danas = { owner: { kind: "person" as const, userId: "dana", name: "Dana Brooks" }, createdBy: { userId: "dana", name: "Dana Brooks" }, status: "connected" as const };

describe("who can use an account, in words", () => {
  const TEAMS = [
    { id: "general", isGeneral: true },
    { id: "sales", isGeneral: false },
    { id: "marketing", isGeneral: false },
  ];
  const uses = (teamId: string, name: string, folder: string | null = null): UsedByEntry => ({ teamId, name, folder });
  const words = (...usedBy: UsedByEntry[]) => teamWords(usedBy, TEAMS).text;

  it("says everyone for General, whole, and for every team folder", () => {
    expect(words(uses("general", "General"))).toBe("Used by everyone");
    expect(words(uses("general", "General"), uses("sales", "Sales"))).toBe("Used by everyone");
    expect(isForEveryone([uses("sales", "Sales"), uses("marketing", "Marketing")], TEAMS.slice(1))).toBe(true);
    // One folder of General's is not everyone, and with no team folder known nobody can tell.
    expect(words(uses("general", "General", "/General/Brand"))).toBe("Used by General › Brand");
    expect(isForEveryone([], [])).toBe(false);
  });

  it("names the one team folder or folder, and counts more", () => {
    expect(words(uses("sales", "Sales"))).toBe("Used by Sales");
    expect(words(uses("sales", "Sales", "/Sales/Leads"))).toBe("Used by Sales › Leads");
    expect(words(uses("sales", "Sales", "/Sales/Leads"), uses("sales", "Sales", "/Sales/Deals"))).toBe("Used by 2 folders in Sales");
    // Whole says more than a folder of it.
    expect(words(uses("sales", "Sales"), uses("sales", "Sales", "/Sales/Deals"))).toBe("Used by Sales");
    expect(words(uses("sales", "Sales"), uses("marketing", "Marketing"))).toBe("Used by 2 team folders");
    expect(words()).toBe("Nobody can use it yet");
  });

  it("says whose own it is", () => {
    const own = { owner: { kind: "person" as const, userId: "dana", name: "Dana Brooks" }, usedBy: null };
    expect(usedByWords(own, TEAMS, "dana").text).toBe("Only you");
    expect(usedByWords(own, TEAMS, "alex").text).toBe("Only Dana");
  });
});

describe("sharing an account", () => {
  it("offers the picker to who may move it, and never on someone else's own", () => {
    expect(sharingState(shared, { userId: "alex", role: "owner" })).toEqual({ current: "workspace", canShare: true, canKeep: true });
    // A member who connected it (as an admin then) may take it; other members see no picker.
    expect(sharingState(shared, { userId: "dana", role: "member" })).toEqual({ current: "workspace", canShare: true, canKeep: true });
    expect(sharingState(shared, { userId: "sam", role: "member" })).toBeNull();
    expect(sharingState(danas, { userId: "dana", role: "admin" })).toEqual({ current: "me", canShare: true, canKeep: true });
    expect(sharingState(danas, { userId: "dana", role: "member" })).toEqual({ current: "me", canShare: false, canKeep: true });
    expect(sharingState(danas, { userId: "alex", role: "owner" })).toBeNull();
    expect(sharingState({ ...shared, status: "disconnected" }, { userId: "alex", role: "owner" })).toBeNull();
  });

  it("lists what stops in words", () => {
    const preview: OwnerChangePreview = {
      to: "me",
      teamsLosing: [
        { teamId: "t1", name: "Hearth & Co.", folder: null },
        { teamId: "t2", name: "Studio", folder: null },
      ],
      routines: [
        { id: "r1", name: "Weekly pipeline report", owner: { userId: "dana", name: "Dana Brooks" } },
        { id: "r2", name: "New lead follow-up", owner: { userId: "sam", name: "Sam Taylor" } },
      ],
      approvals: 1,
      lookups: [{ id: "company_lookup", title: "Find companies" }],
    };
    const text = ownerChangeLines(preview).map((line) => line.map((part) => part.text).join(""));
    expect(text).toEqual([
      "Hearth & Co. and Studio lose it",
      "2 routines pause: Weekly pipeline report (Dana), New lead follow-up (Sam). Their owners get an Inbox item.",
      "1 approval waiting on it is canceled",
      "“Find companies” goes back to Otterflo's own lookup",
    ]);
    // The routines' names are muted.
    expect(ownerChangeLines(preview)[1]!.filter((part) => part.muted).map((part) => part.text)).toEqual(["Weekly pipeline report (Dana)", "New lead follow-up (Sam)"]);
    const one = ownerChangeLines({
      to: "me",
      teamsLosing: [{ teamId: "t1", name: "Sales", folder: "/Sales/Leads" }],
      routines: [{ id: "r1", name: "Digest", owner: { userId: "sam", name: "Sam Taylor" } }],
      approvals: 3,
      lookups: [],
    }).map((line) => line.map((part) => part.text).join(""));
    expect(one).toEqual(["Sales › Leads loses it", "1 routine pauses: Digest (Sam). Its owner gets an Inbox item.", "3 approvals waiting on it are canceled"]);
    expect(ownerChangeLines({ to: "workspace", teamsLosing: [], routines: [], approvals: 0, lookups: [] })).toEqual([]);
  });
});
