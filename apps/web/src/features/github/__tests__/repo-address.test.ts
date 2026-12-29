import { describe, expect, it } from "vitest";
import { DEFAULT_PULL_FILTERS } from "../pull-list/api";
import { mainOf, readRepoSearch, searchOf, spotOf } from "../repo-address";

/* What a repository's address says, and how it is read: a copied link has to show the same place. */

/** What is really in the address: a word that is undefined isn't written. */
const written = (search: object) => Object.fromEntries(Object.entries(search).filter(([, value]) => value !== undefined));
const read = (search: Record<string, unknown>) => spotOf(readRepoSearch(search), "main");

describe("a repository's address", () => {
  it("says nothing about what is as it is at first", () => {
    const first = read({});
    expect(first).toEqual({ tab: "code", branch: "main", folder: "", file: null, pulls: DEFAULT_PULL_FILTERS });
    expect(written(searchOf(first, "main"))).toEqual({});
    expect(mainOf({ defaultBranch: "trunk" })).toBe("trunk");
    expect(mainOf({})).toBe("main");
  });

  it("leads back to the same place", () => {
    const places = [
      { tab: "code" as const, branch: "otterflo/DEV-52-faster", folder: "src/lib", file: null, pulls: DEFAULT_PULL_FILTERS },
      { tab: "code" as const, branch: "main", folder: "src/lib", file: "src/lib/api.ts", pulls: DEFAULT_PULL_FILTERS },
      { tab: "code" as const, branch: "main", folder: "", file: "README.md", pulls: DEFAULT_PULL_FILTERS },
      { tab: "branches" as const, branch: "main", folder: "", file: null, pulls: DEFAULT_PULL_FILTERS },
      { tab: "pulls" as const, branch: "main", folder: "", file: null, pulls: { state: "closed" as const, view: "mine" as const, author: "samtaylor", checks: "failing" as const, q: "time zones", sort: "oldest" as const, cursor: "c2" } },
    ];
    for (const place of places) expect(read(written(searchOf(place, "main")))).toEqual(place);
  });

  it("changes only what somebody moved to", () => {
    // A folder closes the file, a file takes its folder along, a branch leaves both as they are.
    expect(searchOf({ folder: "src" }, "main")).toEqual({ folder: "src", path: undefined });
    expect(searchOf({ folder: "" }, "main")).toEqual({ folder: undefined, path: undefined });
    expect(searchOf({ file: "src/lib/api.ts" }, "main")).toEqual({ path: "src/lib/api.ts", folder: undefined });
    expect(searchOf({ branch: "next" }, "main")).toEqual({ branch: "next" });
    expect(searchOf({ branch: "main" }, "main")).toEqual({ branch: undefined });
    expect(searchOf({ tab: "code" }, "main")).toEqual({ tab: undefined });
  });

  it("clears a filter that was let go", () => {
    expect(searchOf({ pulls: { ...DEFAULT_PULL_FILTERS, q: "zones" } }, "main")).toEqual({ state: undefined, view: undefined, author: undefined, checks: undefined, q: "zones", sort: undefined, cursor: undefined });
  });

  it("leaves out words that mean nothing", () => {
    const place = read({ tab: "settings", state: "gone", view: "all of them", checks: "green", sort: "random", author: "not a login", branch: ["main"], path: { a: 1 } });
    expect(place).toEqual(read({}));
  });

  it("reads a word of digits as that word", () => {
    expect(read({ tab: "pulls", q: 214 }).pulls.q).toBe("214");
    expect(read({ branch: 2026 }).branch).toBe("2026");
  });
});
