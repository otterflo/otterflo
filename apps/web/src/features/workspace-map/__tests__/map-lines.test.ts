import { describe, expect, it } from "vitest";
import type { MapCounts, MapFolder } from "../api";
import { agentPreview, audienceLabel, countLabel, folderLine, inTeamOrder, opensByDefault, previewText, shortLine, subCountLabel } from "../map-lines";
import { isMapTab, MAP_TAB_ID } from "../map-tab";

const counts = (values: Partial<MapCounts> = {}): MapCounts => ({
  folders: 0,
  files: 0,
  documents: 0,
  tasks: 0,
  designs: 0,
  code: 0,
  data: 0,
  images: 0,
  media: 0,
  other: 0,
  ...values,
});

const folder = (name: string, extra: Partial<MapFolder> = {}): MapFolder => ({
  kind: "folder",
  name,
  path: `/${name}`,
  team: { id: `team-${name}`, name, key: name.slice(0, 3).toUpperCase() },
  project: false,
  counts: counts({ files: 48, documents: 48 }),
  size: 0,
  lastActivity: null,
  note: null,
  keyFiles: [],
  databases: [],
  repo: null,
  summary: null,
  children: null,
  ...extra,
});

const repo = (name: string, line: string) =>
  folder(name, { kind: "repo", path: `/Development/${name}`, note: { file: "README.md", lines: [`# ${name}`, line] }, repo: { repo: `acme/${name}`, defaultBranch: "main", build: null, test: null } });

describe("a folder's line", () => {
  it("is the first line of its note that isn't a heading, as plain text", () => {
    expect(folderLine(folder("General", { note: { file: "AGENTS.md", lines: ["# General", "Handbook, policies and the **brand kit**"] } }))).toBe(
      "Handbook, policies and the brand kit",
    );
    expect(folderLine(folder("Sales", { note: { file: "README.md", lines: ["- Leads, [call notes](notes.md) and `pricing` answers"] } }))).toBe(
      "Leads, call notes and pricing answers",
    );
    // Only headings: the one that says more than the folder's name.
    expect(folderLine(folder("Support", { note: { file: "README.md", lines: ["# Support", "## Requests from support@"] } }))).toBe("Requests from support@");
  });

  it("says what is in a folder without a note", () => {
    expect(folderLine(folder("Design", { counts: counts({ files: 15, documents: 3, images: 12, designs: 2 }) }))).toBe("3 documents, 12 images, 2 designs");
    expect(folderLine(folder("New", { counts: counts() }))).toBe("Empty");
    expect(folderLine(folder("Misc", { counts: counts({ files: 2, other: 2 }) }))).toBe("2 files");
  });
});

describe("a team folder's count and audience", () => {
  it("counts repositories, else databases, else files", () => {
    expect(countLabel(folder("Development", { children: [repo("web", "Storefront"), repo("api", "Orders"), folder("Tasks")] }))).toBe("2 repos");
    expect(countLabel(folder("Customer data", { databases: [{ id: "d", name: "Orders", kind: "postgres", status: "ready", tables: 12 }] }))).toBe("1 database");
    expect(countLabel(folder("General", { counts: counts({ files: 1_200 }) }))).toBe("1,200 files");
    expect(subCountLabel(folder("Tasks", { counts: counts({ files: 11, tasks: 11 }) }))).toBe("11 tasks");
    expect(subCountLabel(folder("Specs", { counts: counts({ files: 1 }) }))).toBe("1 file");
  });

  it("is everyone for General, a head count for a small team, else the team's name", () => {
    expect(audienceLabel({ name: "General", isGeneral: true, memberCount: 30 })).toBe("Everyone");
    expect(audienceLabel({ name: "Customer data", isGeneral: false, memberCount: 4 })).toBe("4 people");
    expect(audienceLabel({ name: "Board", isGeneral: false, memberCount: 1 })).toBe("1 person");
    expect(audienceLabel({ name: "Marketing", isGeneral: false, memberCount: 9 })).toBe("Marketing");
    expect(audienceLabel(undefined)).toBeNull();
  });

  it("keeps the Files tree's order, and opens folders that hold repositories", () => {
    const folders = [folder("Development"), folder("General"), folder("Marketing")];
    expect(inTeamOrder(folders, ["team-General", "team-Marketing", "team-Development"]).map((f) => f.name)).toEqual(["General", "Marketing", "Development"]);
    expect(opensByDefault(folder("Development", { children: [repo("web", "Storefront")] }))).toBe(true);
    expect(opensByDefault(folder("General", { children: [folder("Company")] }))).toBe(false);
  });
});

describe("what every agent reads first", () => {
  it("shortens a line to whole phrases", () => {
    expect(shortLine("Handbook, policies and the brand kit")).toBe("handbook, policies");
    expect(shortLine("Launch plans, campaigns, brand assets from Drive")).toBe("launch plans, campaigns");
    expect(shortLine("Leads, call notes and pricing answers")).toBe("leads, call notes");
    expect(shortLine("API keys")).toBe("API keys");
    expect(shortLine("Everything the support team answers every single day")).toBe("everything the support");
    // As much of the next phrase as fits, never ending on a small word.
    expect(shortLine("Orders and payments service", 21)).toBe("orders, payments");
    expect(shortLine("Requests from support@ and the help form")).toBe("requests from support@");
  });

  it("lists the team folders and the open ones' folders, repositories and databases by what they are", () => {
    const development = folder("Development", { note: { file: "README.md", lines: ["The store's code"] }, children: [repo("web", "Storefront and checkout"), folder("Tasks", { note: { file: "README.md", lines: ["One file per task"] } })] });
    const data = folder("Customer data", { databases: [{ id: "d", name: "Orders", kind: "postgres", status: "ready", tables: 12 }] });
    const general = folder("General", { note: { file: "AGENTS.md", lines: ["Handbook, policies and the brand kit"] } });
    const lines = agentPreview([general, development, data], opensByDefault);
    expect(lines).toEqual([
      { depth: 1, name: "General/", detail: "handbook, policies", tone: "plain" },
      { depth: 1, name: "Development/", detail: "", tone: "plain" },
      { depth: 2, name: "web/", detail: "repo acme/web, main", tone: "repo" },
      { depth: 2, name: "Tasks/", detail: "one file per task", tone: "plain" },
      { depth: 1, name: "Customer data/", detail: "database, read-only", tone: "database" },
    ]);
    // Names in a 16-character column after their indent, as on the board.
    expect(lines.map(previewText).map(({ lead, detail }) => lead + detail)).toEqual([
      "  General/        handbook, policies",
      "  Development/",
      "    web/            repo acme/web, main",
      "    Tasks/          one file per task",
      "  Customer data/  database, read-only",
    ]);
  });
});

describe("the map's tab", () => {
  it("is no node id", () => {
    expect(isMapTab(MAP_TAB_ID)).toBe(true);
    expect(isMapTab("4f0e2a77-0000-4000-8000-000000000001")).toBe(false);
    expect(isMapTab(null)).toBe(false);
  });
});
