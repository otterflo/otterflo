import { describe, expect, it } from "vitest";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import { itemTitle } from "@/features/home/words";
import { frontMatterValue, itemTitleOf, markerTitle, skillTitleOf } from "../item-titles";

/*
 * A file that marks something is named for what it marks wherever items are listed by name (Home,
 * search, ⌘K, tabs): the founder saw "Pick up where I left off in SKILL" (2026-12-08).
 */

const ALEX = { userId: "u-alex", name: "Alex Morgan", agent: null };
const PRIVATE = "0b1e5c1a-7f00-8000-8000-000000000001";

function folder(id: string, parentId: string | null, name: string, rootId: string): TreeNode {
  return { id, parentId, rootId, kind: "folder", name, path: "", updatedAt: "2026-12-01T09:00:00.000Z", updatedBy: ALEX };
}
function file(id: string, parentId: string, name: string, rootId: string): TreeNode {
  return { id, parentId, rootId, kind: "file", name, path: "", version: 1, size: 10, mediaType: "text/markdown", updatedAt: "2026-12-01T09:00:00.000Z", updatedBy: ALEX };
}

// /Fernway: MEMORY.md, AGENTS.md, Skills/Launch email/{SKILL.md, template.md}, Projects/Spring launch/{project.md, MEMORY.md},
// Notes/MEMORY.md (not a memory place), Landing page (a design) with a SKILL.md in it; /Private/MEMORY.md.
const tree = loadTree(emptyTree, {
  full: true,
  cursor: "1",
  removed: [],
  nodes: [
    folder("r-fern", null, "Fernway", "r-fern"),
    file("m-fern", "r-fern", "MEMORY.md", "r-fern"),
    file("a-fern", "r-fern", "AGENTS.md", "r-fern"),
    folder("f-skills", "r-fern", "Skills", "r-fern"),
    folder("s-launch", "f-skills", "Launch email", "r-fern"),
    file("s-launch-md", "s-launch", "SKILL.md", "r-fern"),
    file("s-template", "s-launch", "template.md", "r-fern"),
    folder("f-projects", "r-fern", "Projects", "r-fern"),
    folder("p-spring", "f-projects", "Spring launch", "r-fern"),
    file("p-spring-md", "p-spring", "project.md", "r-fern"),
    file("m-spring", "p-spring", "memory.md", "r-fern"),
    folder("f-notes", "r-fern", "Notes", "r-fern"),
    file("m-notes", "f-notes", "MEMORY.md", "r-fern"),
    folder("d-landing", "r-fern", "Landing page", "r-fern"),
    file("d-landing-json", "d-landing", "design.json", "r-fern"),
    file("d-landing-skill", "d-landing", "SKILL.md", "r-fern"),
    folder(PRIVATE, null, "Private", PRIVATE),
    file("m-mine", PRIVATE, "MEMORY.md", PRIVATE),
  ],
});
const node = (id: string) => tree.nodes.get(id)!;

describe("markerTitle", () => {
  it("names a skill's SKILL.md for its skill: its title key, else its folder", () => {
    expect(markerTitle({ name: "SKILL.md", path: "/Fernway/Skills/Launch email/SKILL.md" })).toBe("Launch email");
    expect(markerTitle({ name: "skill.md", path: "/Fernway/Skills/launch-email/skill.md" }, "---\nname: launch-email\ntitle: Fernway launch email\n---\n")).toBe("Fernway launch email");
    // The standard keeps a skill's own keys under metadata.
    expect(markerTitle({ name: "SKILL.md", path: "/Sales/Skills/q1/SKILL.md" }, "---\nname: q1\nmetadata:\n  title: 'Q1 outreach'\n---\nSteps")).toBe("Q1 outreach");
    expect(markerTitle({ name: "SKILL.md", path: "/Sales/Skills/q1/SKILL.md" }, "---\nname: q1\n---\n# Steps\n")).toBe("q1");
  });

  it("names a project's project.md its project, a design.json its design, a folder's AGENTS.md its notes", () => {
    expect(markerTitle({ name: "project.md", path: "/Fernway/Projects/Spring launch/project.md" })).toBe("Spring launch");
    expect(markerTitle({ name: "project.md", path: "/Fernway/Projects/spring/project.md" }, "---\nname: \"Spring launch\"\nstatus: active\n---\n")).toBe("Spring launch");
    // At a team folder's top it is no project (contracts/tasks-api.md): an ordinary file.
    expect(markerTitle({ name: "project.md", path: "/Fernway/project.md" })).toBeNull();
    expect(markerTitle({ name: "design.json", path: "/Coppervale/Landing page/design.json" })).toBe("Landing page");
    expect(markerTitle({ name: "AGENTS.md", path: "/Sales/AGENTS.md" })).toBe("Sales notes");
  });

  it("names a memory file its place's memory, and the person's own theirs", () => {
    expect(markerTitle({ name: "MEMORY.md", path: "/Fernway/MEMORY.md" })).toBe("Fernway memory");
    expect(markerTitle({ name: "MEMORY.md", path: "/Fernway/Projects/Spring launch/MEMORY.md" })).toBe("Spring launch memory");
    expect(markerTitle({ name: "MEMORY.md", path: "/Private/MEMORY.md" })).toBe("Your memory");
    expect(markerTitle({ name: "MEMORY.md", path: "/My files/MEMORY.md" })).toBe("Your memory");
  });

  it("leaves every other file to its own name", () => {
    expect(markerTitle({ name: "Launch plan.md", path: "/Fernway/docs/Launch plan.md" })).toBeNull();
    expect(markerTitle({ name: "SKILL.md", path: "/SKILL.md" })).toBeNull();
  });
});

describe("Home's names", () => {
  it("never calls a skill SKILL or a memory file MEMORY", () => {
    expect(itemTitle({ name: "SKILL.md", path: "/Fernway/Skills/Launch email/SKILL.md" })).toBe("Launch email");
    expect(itemTitle({ name: "SKILL.md", path: "/Fernway/Skills/Launch email/SKILL.md" }, "---\nname: launch-email\n---\n\n## Steps\n")).toBe("Launch email");
    expect(itemTitle({ name: "MEMORY.md", path: "/Fernway/MEMORY.md" }, "- Launch day is December 29. <!-- id=m_1 -->\n")).toBe("Fernway memory");
  });
});

describe("itemTitleOf", () => {
  it("names marker files in the tree by what they mark", () => {
    expect(itemTitleOf(node("s-launch-md"), tree)).toBe("Launch email");
    expect(itemTitleOf(node("p-spring-md"), tree)).toBe("Spring launch");
    expect(itemTitleOf(node("d-landing-json"), tree)).toBe("Landing page");
    expect(itemTitleOf(node("a-fern"), tree)).toBe("Fernway notes");
    expect(itemTitleOf(node("m-fern"), tree)).toBe("Fernway memory");
    expect(itemTitleOf(node("m-spring"), tree)).toBe("Spring launch memory");
    expect(itemTitleOf(node("m-mine"), tree)).toBe("Your memory");
  });

  it("keeps the real name of a MEMORY.md outside a memory place and of a SKILL.md outside a skill", () => {
    expect(itemTitleOf(node("m-notes"), tree)).toBe("MEMORY.md");
    // A design is never a skill.
    expect(itemTitleOf(node("d-landing-skill"), tree)).toBe("SKILL.md");
    expect(itemTitleOf(node("s-template"), tree)).toBe("template.md");
    expect(itemTitleOf(node("s-launch"), tree)).toBe("Launch email");
  });

  it("gives a skill its SKILL.md's title", () => {
    expect(skillTitleOf(node("s-launch"), tree)).toBe("Launch email");
  });
});

describe("frontMatterValue", () => {
  it("reads a top-level key before one under metadata, quotes taken off", () => {
    const text = "---\nmetadata:\n  title: Nested\ntitle: \"Top\"\n---\nBody";
    expect(frontMatterValue(text, "title")).toBe("Top");
    expect(frontMatterValue("---\nmetadata:\n  title: Nested\n---\n", "title")).toBe("Nested");
    expect(frontMatterValue("---\nother:\n  title: Elsewhere\n---\n", "title")).toBeNull();
    expect(frontMatterValue("No front matter\ntitle: Body", "title")).toBeNull();
    expect(frontMatterValue(null, "title")).toBeNull();
  });
});
