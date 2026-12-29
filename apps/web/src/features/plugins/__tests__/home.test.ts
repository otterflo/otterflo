import { describe, expect, it } from "vitest";
import { askedPlace, entryOffer, matchesQuery, pluginMatches } from "../home";
import type { CatalogEntry } from "../types";
import { ASKED, CATALOG, GITHUB, HELLO_MAIL, ME, NOTION } from "./fixtures";

const entryOf = (provider: string): CatalogEntry => CATALOG.entries.find((entry) => entry.provider === provider)!;
const locked = (entry: CatalogEntry): CatalogEntry => ({ ...entry, available: false, reason: "not_linked", connected: 0 });

describe("what an app offers, and how a search finds it", () => {
  it("finds plugins and entries by every word of a search", () => {
    expect(matchesQuery(["Notion", "Files and data"], "")).toBe(true);
    expect(matchesQuery(["Notion", "Files and data"], "files notion")).toBe(true);
    expect(matchesQuery(["Notion", "Files and data"], "files slack")).toBe(false);
    expect(pluginMatches(HELLO_MAIL, "hello imap")).toBe(true);
    expect(pluginMatches(NOTION, "email")).toBe(false);
    // A mailbox's triggers: "email arrives" finds it.
    expect(pluginMatches(HELLO_MAIL, "email arrives")).toBe(true);
  });

  it("offers each person what they can do with an entry: connect, open, link, or ask an admin", () => {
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

  it("says where agents asked, only where the person can open it", () => {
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
