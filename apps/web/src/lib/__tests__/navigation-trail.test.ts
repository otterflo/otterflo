import { describe, expect, it } from "vitest";
import { MAX_TRAIL, readTrail, recordLocation, withEntry, type TrailEntry } from "@/lib/navigation-trail";

/* Where a tab has been, for Design's way back (contracts/design.md, "Where a design opens"). */

const entry = (href: string): TrailEntry => ({ href, pathname: href.split("?")[0]! });

describe("the tab's trail", () => {
  it("adds each new page at the end, newest last", () => {
    const trail = withEntry(withEntry([], entry("/w/acme")), entry("/w/acme/chats"));
    expect(trail.map((each) => each.href)).toEqual(["/w/acme", "/w/acme/chats"]);
  });

  it("counts the same address twice in a row once, but a page seen again later again", () => {
    const once = withEntry([entry("/w/acme"), entry("/w/acme/search?q=ads")], entry("/w/acme/search?q=ads"));
    expect(once.map((each) => each.href)).toEqual(["/w/acme", "/w/acme/search?q=ads"]);
    const again = withEntry(once, entry("/w/acme"));
    expect(again.map((each) => each.href)).toEqual(["/w/acme", "/w/acme/search?q=ads", "/w/acme"]);
    // A new query is a new place.
    expect(withEntry(again, entry("/w/acme?chat=1")).length).toBe(4);
  });

  it("keeps only the newest pages", () => {
    let trail: readonly TrailEntry[] = [];
    for (let index = 0; index < MAX_TRAIL + 5; index++) trail = withEntry(trail, entry(`/w/acme/inbox?page=${index}`));
    expect(trail).toHaveLength(MAX_TRAIL);
    expect(trail[0]!.href).toBe("/w/acme/inbox?page=5");
    expect(trail[MAX_TRAIL - 1]!.href).toBe(`/w/acme/inbox?page=${MAX_TRAIL + 4}`);
  });

  it("records what the router shows, with or without session storage", () => {
    recordLocation(entry("/w/acme/design"));
    recordLocation(entry("/w/acme/design"));
    recordLocation(entry("/w/acme/design/social-posts-4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b"));
    expect(readTrail().slice(-2).map((each) => each.href)).toEqual(["/w/acme/design", "/w/acme/design/social-posts-4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b"]);
  });
});
