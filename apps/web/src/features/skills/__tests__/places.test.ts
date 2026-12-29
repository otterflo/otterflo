import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import { checkFolderUpload, checkZip, defaultPlace, githubRepo, githubTree, placeKey, skillFiles, skillPlaces } from "../places";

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

  it("refuses a skill over 50 files beside its SKILL.md, or over 5 MB", () => {
    const files = (count: number) => [{ path: "Big/SKILL.md", size: 1 }, ...Array.from({ length: count }, (_, index) => ({ path: `Big/file-${index}.md`, size: 1 }))];
    expect(checkFolderUpload(files(50)).problem).toBeNull();
    expect(checkFolderUpload(files(51)).problem).toBe("Big has 52 files. A skill can hold at most 50.");
    expect(checkFolderUpload([{ path: "Big/SKILL.md", size: 1 }, { path: "Big/video.mp4", size: 6 * 1024 * 1024 }]).problem).toMatch(/5 MB/);
  });

  it("refuses skills that are too much together for one upload", () => {
    const five = Array.from({ length: 5 }, (_, index) => [
      { path: `skills/${index}/SKILL.md`, size: 1 },
      { path: `skills/${index}/pictures.pdf`, size: 4 * 1024 * 1024 },
    ]).flat();
    expect(checkFolderUpload(five.slice(0, 8)).problem).toBeNull();
    expect(checkFolderUpload(five).problem).toBe("Those skills are over 19 MB together. Upload fewer at a time.");
  });

  it("counts what a computer, git or a package manager left in the folder for nothing", () => {
    const left = Array.from({ length: 300 }, (_, index) => ({ path: `Launch email/node_modules/a/${index}.js`, size: 1024 * 1024 }));
    const git = [{ path: "Launch email/.git/objects/pack.bin", size: 60 * 1024 * 1024 }, { path: "Launch email/.DS_Store", size: 100 }];
    expect(checkFolderUpload([{ path: "Launch email/SKILL.md", size: 900 }, ...left, ...git])).toEqual({ skills: ["Launch email"], problem: null });
    expect(checkFolderUpload([{ path: "app/node_modules/pkg/SKILL.md", size: 1 }]).problem).toMatch(/no SKILL\.md/);
  });

  it("takes a skill inside another one's folder as a part of it", () => {
    expect(checkFolderUpload([{ path: "Launch email/SKILL.md", size: 1 }, { path: "Launch email/examples/short/SKILL.md", size: 1 }]).skills).toEqual(["Launch email"]);
    expect(checkFolderUpload([{ path: "SKILL.md", size: 1 }, { path: "more/SKILL.md", size: 1 }]).skills).toEqual(["Skill"]);
    expect(checkFolderUpload([{ path: "Launch/SKILL.md", size: 1 }, { path: "Launch day/SKILL.md", size: 1 }]).skills).toEqual(["Launch", "Launch day"]);
  });
});

describe("skillFiles", () => {
  it("sends the skills' own files and nothing else of the folder", () => {
    const files = ["repo/README.md", "repo/skills/One/SKILL.md", "repo/skills/One/.DS_Store", "repo/skills/One/parts/a.md", "repo/skills/Two/skill.md", "repo/.git/config", "repo/skills/notes.md"].map((path) => ({ path, size: 1 }));
    expect(skillFiles(files).map((file) => file.path)).toEqual(["repo/skills/One/SKILL.md", "repo/skills/One/parts/a.md", "repo/skills/Two/skill.md"]);
  });
});

describe("checkZip", () => {
  it("takes a .zip that fits, in any letter case", () => {
    expect(checkZip({ name: "Launch.ZIP", size: 10 })).toBeNull();
    expect(checkZip({ name: "skill.zip", size: 19 * 1024 * 1024 })).toBeNull();
  });

  it("says what is wrong with anything else", () => {
    expect(checkZip({ name: "notes.md", size: 10 })).toBe("Pick a .zip, or a folder with a SKILL.md.");
    expect(checkZip({ name: "skill.zip", size: 20 * 1024 * 1024 })).toMatch(/over 19 MB/);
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
