import { describe, expect, it } from "vitest";
import { missingLabel, unplacedTitle } from "../needs-fixing";

describe("files that need fixing", () => {
  it("says what keeps a file out of the columns", () => {
    expect(missingLabel({ id: null, status: null })).toBe("No properties");
    expect(missingLabel({ id: "MKT-4", status: null })).toBe("No status");
    expect(missingLabel({ id: null, status: "todo" })).toBe("No ID");
  });

  it("names a file by its title, else its file name without .md", () => {
    expect(unplacedTitle({ title: "launch ideas", path: "/Marketing/tasks/launch ideas.md" })).toBe("launch ideas");
    expect(unplacedTitle({ title: "", path: "/Marketing/tasks/launch ideas.md" })).toBe("launch ideas");
  });
});
