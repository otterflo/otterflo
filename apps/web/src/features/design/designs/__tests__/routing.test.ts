import { describe, expect, it } from "vitest";
import { pathIn } from "@/lib/links";
import type { TrailEntry } from "@/lib/navigation-trail";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { designOf } from "@/features/files/open-node";
import { artboardIn, designOrigin, designRedirect, placeOf, validateDesignSearch } from "../routing";

/*
 * A design's address in Design (contracts/web-addresses.md, "Redirects"; contracts/design.md,
 * "Where a design opens"): where a Design address belongs, and where the back button goes.
 */

const DESIGN = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const DESIGN_HEX = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";
const ARTBOARD = "0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41";
const ARTBOARD_HEX = "0b9c6c1e5a8d4f5e9b512d1f0c8e7a41";
const BRIEF = "1a2b3c4d-1111-4222-8333-444455556666";
const BRIEF_HEX = "1a2b3c4d111142228333444455556666";
const OTHER_DESIGN = "9d8c7b6a-2222-4333-8444-555566667777";
const OTHER_HEX = "9d8c7b6a222243338444555566667777";
const KIT = "7c6b5a49-3333-4444-8555-666677778888";
const KIT_HEX = "7c6b5a49333344448555666677778888";
const TOKENS_HEX = "8d7c6b5a333344448555666677778888";
const CHAT_HEX = "5e6f7a8b333344448555666677778888";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: DESIGN, name: "Social posts", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "manifest", name: "design.json", parentId: DESIGN, rootId: "m" }),
    node({ id: "boards", name: "artboards", kind: "folder", parentId: DESIGN, rootId: "m" }),
    node({ id: ARTBOARD, name: "instagram-post.html", parentId: "boards", rootId: "m" }),
    node({ id: OTHER_DESIGN, name: "Launch ads.design", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: BRIEF, name: "Brief.md", parentId: "m", rootId: "m" }),
    node({ id: KIT, name: "Tide brand", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "8d7c6b5a-3333-4444-8555-666677778888", name: "tokens.json", parentId: KIT, rootId: "m" }),
  ]),
);

const entry = (href: string): TrailEntry => ({ href, pathname: href.split(/[?#]/)[0]! });
const here = { workspaceSlug: "acme", isThisDesign: (nodeId: string) => designOf(tree, nodeId)?.id === DESIGN };
const designPage = `/w/acme/design/social-posts-${DESIGN_HEX}`;

describe("where a Design address belongs", () => {
  it("shows a design at its own address as it is", () => {
    expect(designRedirect(tree, `social-posts-${DESIGN_HEX}`)).toBeNull();
  });

  it("puts an out-of-date name or an old link's whole id right", () => {
    expect(pathIn("acme", designRedirect(tree, `spring-posts-${DESIGN_HEX}`)!)).toBe(designPage);
    expect(pathIn("acme", designRedirect(tree, DESIGN)!)).toBe(designPage);
    expect(pathIn("acme", designRedirect(tree, OTHER_HEX)!)).toBe(`/w/acme/design/launch-ads-${OTHER_HEX}`);
  });

  it("opens a file inside a design as its design, and anything else at its file address", () => {
    expect(pathIn("acme", designRedirect(tree, `instagram-post-${ARTBOARD_HEX}`)!)).toBe(designPage);
    expect(pathIn("acme", designRedirect(tree, `brief-${BRIEF_HEX}`)!)).toBe(`/w/acme/files/brief-${BRIEF_HEX}`);
  });

  it("shows a brand kit at its own address, and a file in it as the file it is", () => {
    expect(designRedirect(tree, `tide-brand-${KIT_HEX}`)).toBeNull();
    expect(pathIn("acme", designRedirect(tree, KIT)!)).toBe(`/w/acme/design/tide-brand-${KIT_HEX}`);
    expect(pathIn("acme", designRedirect(tree, `tokens-${TOKENS_HEX}`)!)).toBe(`/w/acme/files/tokens-json-${TOKENS_HEX}`);
  });

  it("leaves an address the tree has nothing for to say so, never a 404", () => {
    expect(designRedirect(tree, `gone-${CHAT_HEX}`)).toBeNull();
    expect(designRedirect(tree, "social-posts")).toBeNull();
    expect(designRedirect(tree, undefined)).toBeNull();
  });
});

describe("the artboard an address asks for", () => {
  it("is the one whose file it named, before it became the design's", () => {
    expect(artboardIn(tree, `instagram-post-${ARTBOARD_HEX}`)).toBe(ARTBOARD);
    expect(artboardIn(tree, `social-posts-${DESIGN_HEX}`)).toBeNull();
    expect(artboardIn(tree, `brief-${BRIEF_HEX}`)).toBeNull();
    expect(artboardIn(tree, undefined)).toBeNull();
  });

  it("is an artboard's id, or its file's, and nothing else", () => {
    expect(validateDesignSearch({ artboard: "k3f9x2ab" })).toEqual({ artboard: "k3f9x2ab" });
    expect(validateDesignSearch({ artboard: ARTBOARD })).toEqual({ artboard: ARTBOARD });
    expect(validateDesignSearch({ artboard: "<b>", chat: "new" })).toEqual({ artboard: undefined });
    expect(validateDesignSearch({ artboard: 4 })).toEqual({ artboard: undefined });
  });
});

describe("the way back", () => {
  it("goes to the page the tab came from", () => {
    expect(designOrigin([entry("/w/acme"), entry(`/w/acme/chats/q4-renewals-${CHAT_HEX}`), entry(designPage)], here)).toEqual({
      href: `/w/acme/chats/q4-renewals-${CHAT_HEX}`,
      kind: "chat",
      label: "Chat",
      id: "5e6f7a8b-3333-4444-8555-666677778888",
    });
    // Before the design page itself is in the trail, too.
    expect(designOrigin([entry("/w/acme/search?q=posts")], here)).toEqual({ href: "/w/acme/search?q=posts", kind: "search", label: "Search" });
  });

  it("skips this design's own Design addresses, under any name", () => {
    const trail = [entry("/w/acme"), entry(`/w/acme/design/old-name-${DESIGN_HEX}`), entry(`/w/acme/design/social-posts-${DESIGN_HEX}`), entry(designPage)];
    expect(designOrigin(trail, here)).toEqual({ href: "/w/acme", kind: "files", label: "Home" });
  });

  it("goes back to the design in Files, where Open in Designs was pressed", () => {
    const inFiles = `/w/acme/files/social-posts-${DESIGN_HEX}?chat=${CHAT_HEX}`;
    expect(designOrigin([entry("/w/acme"), entry(inFiles), entry(designPage)], here)).toEqual({ href: inFiles, kind: "files", label: "Home" });
    // A file inside it, opened as itself in Files (the problem bar's link), is a page of Files too.
    const raw = `/w/acme/files/instagram-post-${ARTBOARD_HEX}`;
    expect(designOrigin([entry("/w/acme"), entry(raw), entry(designPage)], here)).toEqual({ href: raw, kind: "files", label: "Home" });
    // Its old preview address (2026-12-06) too.
    const preview = `/w/acme/files/social-posts-${DESIGN_HEX}/preview`;
    expect(designOrigin([entry("/w/acme"), entry(preview), entry(designPage)], here)).toEqual({ href: preview, kind: "files", label: "Home" });
  });

  it("goes back to another design, every design, or a task", () => {
    expect(designOrigin([entry(`/w/acme/design/launch-ads-${OTHER_HEX}`), entry(designPage)], here)).toMatchObject({ kind: "design", id: OTHER_DESIGN });
    expect(designOrigin([entry("/w/acme/design"), entry(designPage)], here)).toMatchObject({ href: "/w/acme/design", kind: "designs", label: "Designs" });
    expect(designOrigin([entry("/w/acme/tasks/mkt-12/review-the-posts"), entry(designPage)], here)).toMatchObject({ kind: "task", label: "MKT-12" });
  });

  it("has none when the tab came from outside the workspace, or from nowhere", () => {
    expect(designOrigin([entry("/w/harbor/inbox"), entry(designPage)], here)).toBeNull();
    expect(designOrigin([entry("/sign-in"), entry(designPage)], here)).toBeNull();
    expect(designOrigin([entry(designPage)], here)).toBeNull();
    expect(designOrigin([], here)).toBeNull();
  });
});

describe("what a page is called on the back button", () => {
  it("names each page the way back can lead to", () => {
    expect(placeOf("/")).toEqual({ kind: "files", label: "Home" });
    expect(placeOf(`/files/brief-${BRIEF_HEX}`)).toEqual({ kind: "files", label: "Home" });
    expect(placeOf(`/tables/prod-${BRIEF_HEX}/public.contacts`)).toEqual({ kind: "files", label: "Home" });
    expect(placeOf("/map")).toEqual({ kind: "files", label: "Home" });
    expect(placeOf("/chats")).toEqual({ kind: "chats", label: "Chats" });
    expect(placeOf("/inbox")).toEqual({ kind: "inbox", label: "Inbox" });
    expect(placeOf("/tasks/MKT-12")).toEqual({ kind: "task", label: "MKT-12" });
    expect(placeOf("/tasks/all")).toEqual({ kind: "work", label: "Tasks" });
    expect(placeOf(`/projects/spring-launch-${BRIEF_HEX}`)).toEqual({ kind: "project", label: "Project" });
    expect(placeOf("/design")).toEqual({ kind: "designs", label: "Designs" });
    expect(placeOf("/routines/paused")).toEqual({ kind: "routines", label: "Routines" });
    expect(placeOf("/plugins")).toEqual({ kind: "plugins", label: "Plugins" });
    expect(placeOf("/settings/members")).toEqual({ kind: "settings", label: "Settings" });
    expect(placeOf("/approvals/1")).toEqual({ kind: "page", label: "Back" });
  });
});
