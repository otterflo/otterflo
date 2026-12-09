import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import { checkFolderUpload, defaultPlace, githubRepo, githubTree, placeKey, skillPlaces } from "../places";

/*
 * Where a skill can be made or imported, and the checks a folder upload gets before it is sent
 * (contracts/skills.md, "Scopes", "Imports").
 */

const team = (over: Partial<Team>): Team => ({
  id: "t",
  name: "Team",
  key: "T",
  color: "indigo",
  icon: "home",
  rootId: "root",
  isGeneral: false,
  memberCount: 3,
  isMember: true,
  ...over,
});

const teams = [
  team({ id: "fern", name: "Fernway", rootId: "r-fern" }),
  team({ id: "gen", name: "General", rootId: "r-gen", isGeneral: true }),
  team({ id: "copp", name: "Coppervale", rootId: "r-copp" }),
  team({ id: "sales", name: "Sales", rootId: "r-sales", isMember: false }),
];

describe("skillPlaces", () => {
  it("offers How we work to owners and admins, the teamspaces they can write (General first), and Private", () => {
    const places = skillPlaces({ teams, canManage: true, canWrite: (each) => each.id !== "copp", workspaceName: "Acme Studio" });
    expect(places.map((place) => place.label)).toEqual(["How we work", "General › Skills", "Fernway › Skills", "Private › Skills"]);
    expect(places[2]!.rule).toBe("Only people who can edit Fernway can add skills there.");
    expect(places[2]!.target).toEqual({ scope: "team", teamId: "fern" });
  });

  it("leaves How we work out for members", () => {
    const places = skillPlaces({ teams, canManage: false, canWrite: () => true, workspaceName: "Acme Studio" });
    expect(places.map((place) => place.key)).toEqual(["team:gen", "team:fern", "team:copp", "personal"]);
  });

  it("starts on the place asked for, else the first teamspace that isn't General", () => {
    const places = skillPlaces({ teams, canManage: true, canWrite: () => true, workspaceName: "Acme Studio" });
    expect(defaultPlace(places, { scope: "team", teamId: "copp" })?.key).toBe("team:copp");
    expect(defaultPlace(places, { scope: "personal" })?.key).toBe("personal");
    expect(defaultPlace(places, { scope: "team", teamId: "sales" })?.key).toBe("team:fern");
    expect(defaultPlace(places, null)?.key).toBe("team:fern");
    expect(placeKey({ scope: "team", teamId: "fern" })).toBe("team:fern");
  });
});

describe("checkFolderUpload", () => {
  it("finds the skill folders in a pick", () => {
    expect(checkFolderUpload([{ path: "Launch email/SKILL.md", size: 900 }, { path: "Launch email/template.md", size: 1840 }])).toEqual({ skills: ["Launch email"], problem: null });
    expect(
      checkFolderUpload([
        { path: "skills/Press release/SKILL.md", size: 10 },
        { path: "skills/Launch day checklist/skill.md", size: 10 },
      ]).skills,
    ).toEqual(["Press release", "Launch day checklist"]);
  });

  it("refuses a folder without a SKILL.md", () => {
    expect(checkFolderUpload([{ path: "Notes/readme.md", size: 10 }]).problem).toMatch(/no SKILL\.md/);
    expect(checkFolderUpload([]).problem).toMatch(/empty/);
  });

  it("refuses paths that leave the folder", () => {
    expect(checkFolderUpload([{ path: "Launch email/SKILL.md", size: 1 }, { path: "../secrets.txt", size: 1 }]).problem).toMatch(/leaves the folder/);
  });

  it("refuses a skill over 50 files or 5 MB", () => {
    const many = Array.from({ length: 51 }, (_, index) => ({ path: `Big/file-${index}.md`, size: 1 }));
    expect(checkFolderUpload([{ path: "Big/SKILL.md", size: 1 }, ...many]).problem).toMatch(/at most 50/);
    expect(checkFolderUpload([{ path: "Big/SKILL.md", size: 1 }, { path: "Big/video.mp4", size: 6 * 1024 * 1024 }]).problem).toMatch(/5 MB/);
  });
});

describe("githubRepo", () => {
  it("reads a repository from what people paste", () => {
    expect(githubRepo("github.com/acme-example/brand-skills")).toBe("acme-example/brand-skills");
    expect(githubRepo("https://github.com/acme-example/brand-skills.git")).toBe("acme-example/brand-skills");
    expect(githubRepo("acme-example/brand-skills")).toBe("acme-example/brand-skills");
    expect(githubRepo("https://github.com/acme-example/brand-skills/tree/main/launch")).toBe("acme-example/brand-skills");
  });

  it("is null for anything else", () => {
    expect(githubRepo("")).toBeNull();
    expect(githubRepo("not a repo")).toBeNull();
    expect(githubRepo("https://example.com")).toBeNull();
  });

  it("reads a branch and a path from a tree address", () => {
    expect(githubTree("https://github.com/acme-example/brand-skills/tree/main/launch")).toEqual({ ref: "main", path: "launch" });
    expect(githubTree("github.com/acme-example/brand-skills")).toEqual({});
  });
});
