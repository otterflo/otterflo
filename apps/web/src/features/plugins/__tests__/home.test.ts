import { describe, expect, it } from "vitest";
import { askedCount, askedPlace, catalogEntries, categoryCounts, entryMatches, entryOffer, isCategory, matchesQuery, pluginMatches } from "../home";
import type { CatalogEntry } from "../types";
import { ASKED, CATALOG, GITHUB, HELLO_MAIL, ME, NOTION } from "./fixtures";

const entryOf = (provider: string): CatalogEntry => CATALOG.entries.find((entry) => entry.provider === provider)!;
const locked = (entry: CatalogEntry): CatalogEntry => ({ ...entry, available: false, reason: "not_linked", connected: 0 });

describe("the Plugins home (contracts/plugins.md, \"The home\")", () => {
  it("finds plugins and entries by every word of a search", () => {
    expect(matchesQuery(["Notion", "Files and data"], "")).toBe(true);
    expect(matchesQuery(["Notion", "Files and data"], "files notion")).toBe(true);
    expect(matchesQuery(["Notion", "Files and data"], "files slack")).toBe(false);
    expect(pluginMatches(HELLO_MAIL, "hello imap")).toBe(true);
    expect(pluginMatches(NOTION, "email")).toBe(false);
    // A mailbox's triggers: "email arrives" finds it.
    expect(pluginMatches(HELLO_MAIL, "email arrives")).toBe(true);
    expect(entryMatches({ ...entryOf("imap"), counts: { reads: 5, changes: 4, triggers: 0 } }, "changes")).toBe(true);
  });

  it("puts the catalog in its groups' order, one group when a category names it", () => {
    expect(catalogEntries([...CATALOG.entries].reverse(), { category: "all", query: "" }).map((entry) => entry.group)).toEqual([
      "email",
      "dev_and_chat",
      "dev_and_chat",
      "social",
      "ads",
      "commerce",
      "files_and_data",
      "files_and_data",
      "more",
    ]);
    expect(catalogEntries(CATALOG.entries, { category: "files_and_data", query: "" }).map((entry) => entry.provider)).toEqual(["notion", "postgres"]);
    expect(catalogEntries(CATALOG.entries, { category: "all", query: "sample chat" }).map((entry) => entry.name)).toEqual(["Sample Chat"]);
    expect(categoryCounts(CATALOG.entries)).toEqual({
      all: 9,
      groups: [
        { id: "email", title: "Email", count: 1 },
        { id: "dev_and_chat", title: "Dev and chat", count: 2 },
        { id: "social", title: "Social", count: 1 },
        { id: "ads", title: "Ads", count: 1 },
        { id: "commerce", title: "Commerce", count: 1 },
        { id: "files_and_data", title: "Files and data", count: 2 },
        { id: "more", title: "More", count: 1 },
      ],
    });
    expect(isCategory("email")).toBe(true);
    expect(isCategory("everything")).toBe(false);
  });

  it("offers each person what they can do with an entry: connect, open, link, or ask an admin (Q5)", () => {
    const linked = { canLink: false };
    expect(entryOffer(entryOf("notion"), "member", linked)).toEqual({ kind: "connect" });
    expect(entryOffer(entryOf("github"), "member", linked)).toEqual({ kind: "open" });
    // GitHub and databases are the owners' and admins' to add.
    expect(entryOffer({ ...entryOf("github"), connected: 0 }, "member", linked)).toEqual({ kind: "ask" });
    expect(entryOffer({ ...entryOf("github"), connected: 0 }, "admin", linked)).toEqual({ kind: "connect" });
    expect(entryOffer(entryOf("postgres"), "member", linked)).toEqual({ kind: "ask" });
    // While the server isn't linked: a server admin links it, a member asks, an owner hears why.
    expect(entryOffer(locked(entryOf("notion")), "owner", { canLink: true })).toEqual({ kind: "link" });
    expect(entryOffer(locked(entryOf("notion")), "member", { canLink: false })).toEqual({ kind: "ask" });
    expect(entryOffer(locked(entryOf("notion")), "owner", { canLink: false })).toEqual({ kind: "none", why: "Needs Otterflo Cloud" });
    expect(entryOffer({ ...entryOf("notion"), available: false, reason: "in_review", connected: 0 }, "member", linked)).toEqual({ kind: "none", why: "In review" });
    expect(GITHUB.kind).toBe("github");
  });

  it("says how often agents asked, and where, only where the person can open it", () => {
    expect(askedCount(4)).toBe("Asked 4×");
    expect(askedPlace(ASKED[0]!, ME.id)).toBe("Spring launch notes · Claude Code for Sam Taylor");
    expect(askedPlace({ latest: { ...ASKED[0]!.latest!, person: { userId: ME.id, name: ME.name }, where: { kind: "task", taskId: "COPV-2", title: "New hero copy" } } }, ME.id)).toBe(
      "COPV-2 New hero copy · Claude Code for you",
    );
    expect(askedPlace({ latest: { ...ASKED[0]!.latest!, agent: { id: "otterflo", name: "Otterflo" }, where: { kind: "routine", routineId: "r", name: "Weekly studio status" } } }, ME.id)).toBe(
      "Routine · Weekly studio status · Otterflo",
    );
    expect(askedPlace({ latest: null }, ME.id)).toBeNull();
  });
});
