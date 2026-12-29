import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { parseDoneAction, type DoneAction } from "@/features/runs/done-actions";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import type { RunFileChange } from "../run-types";
import { markup, scene } from "./open-chat-fixtures";

/*
 * What stands under an agent's answer as it renders (server-side, no browser): the cards, their tags and
 * links, a line for what has no card, and nothing that tells of what a reader can't open.
 */

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "dev", name: "Development", kind: "folder", path: "/Development" }),
    node({ id: "plan", name: "plan.md", parentId: "dev", rootId: "dev", path: "/Development/plan.md", version: 4 }),
    node({ id: "code", name: "send.ts", parentId: "dev", rootId: "dev", path: "/Development/send.ts", mediaType: "text/typescript" }),
    ...["a", "b", "c", "d", "e"].map((id) => node({ id, name: `${id}.ts`, parentId: "dev", rootId: "dev", path: `/Development/${id}.ts`, mediaType: "text/typescript" })),
    node({ id: "invite", name: "Invite screen", kind: "folder", parentId: "dev", rootId: "dev", path: "/Development/Invite screen" }),
    node({ id: "manifest", name: "design.json", parentId: "invite", rootId: "dev", path: "/Development/Invite screen/design.json", mediaType: "application/json" }),
    node({ id: "boards", name: "artboards", kind: "folder", parentId: "invite", rootId: "dev", path: "/Development/Invite screen/artboards" }),
    node({ id: "phone", name: "Phone.html", parentId: "boards", rootId: "dev", path: "/Development/Invite screen/artboards/Phone.html", mediaType: "text/html" }),
  ]),
);
const page = vi.hoisted(() => ({ thing: null as { kind: string; id: string } | null }));
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => tree,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
}));
vi.mock("@/features/changes/undo-change", () => ({ useUndoChange: () => ({ undo: () => Promise.resolve({ undone: [], gone: [], left: [], back: false, canceled: true }), busy: false }) }));
vi.mock("../beside/about", async (original) => ({
  ...(await original<typeof import("../beside/about")>()),
  usePageThing: () => page.thing,
}));

const { TurnMade } = await import("../turn-made");
const { setUndone } = await import("../change-undone");

const changed = (nodeId: string, path: string, change: Partial<RunFileChange> = {}): RunFileChange => ({ nodeId, path, version: 4, baseVersion: 3, added: 2, removed: 1, ...change });
let seq = 0;
const did = (raw: Record<string, unknown>): DoneAction => parseDoneAction(++seq, { path: null, undo: null, ...raw })!;

const DEVELOPMENT = { id: "t-dev", name: "Development", key: "DEV", color: "purple", icon: "rocket", rootId: "dev", isGeneral: false, memberCount: 4 } as unknown as Team;

function draw({ files = [], done = [], paths, runId = "run-1", mine = true }: { files?: RunFileChange[]; done?: DoneAction[]; paths?: string[]; runId?: string; mine?: boolean }): string {
  const at = scene();
  at.client.setQueryData(queryKeys.teams(at.workspaceId), [DEVELOPMENT]);
  return markup(at, createElement(TurnMade, { runId, done, files, paths: paths ?? files.map(({ path }) => path), mine }));
}
const wordsOf = (html: string) =>
  html
    .replace(/<span class="sr-only">[^<]*<\/span>/g, "")
    .replace(/<[^>]+>/g, "|")
    .replace(/\|+/g, "|")
    .replace(/&#x27;/g, "'");

describe("the cards under an answer", () => {
  it("name the thing, say how much changed, and are a link to it", () => {
    const html = draw({ files: [changed("code", "/Development/send.ts", { added: 64, removed: 21 })] });
    expect(wordsOf(html)).toContain("|send.ts|");
    expect(html).toContain("+64");
    expect(html).toContain("\u221221");
    expect(html).toMatch(/<a [^>]*href="[^"]*\/w\/acme\/files\/[^"]*code[^"]*"/);
    // Where it is, for the pointer: the card has no line for it.
    expect(html).toContain('title="Development');
    // Its menu has a name for people who don't see the three dots.
    expect(html).toContain('aria-label="More for send.ts"');
  });

  it("have no tag while nobody counted, and say New for what the agent made", () => {
    const unknown = draw({ paths: ["/Development/plan.md"] });
    expect(wordsOf(unknown)).toContain("|plan.md|");
    expect(unknown).not.toContain('data-slot="tag"');
    expect(wordsOf(draw({ files: [changed("plan", "/Development/plan.md", { baseVersion: 0 })] }))).toContain("|New|");
  });

  it("show a design's picture and its folder, unless that design is the page beside the chat", () => {
    const files = [changed("phone", "/Development/Invite screen/artboards/Phone.html"), changed("manifest", "/Development/Invite screen/design.json")];
    const html = draw({ files });
    expect(html).toContain('data-slot="thing-card-picture"');
    expect(wordsOf(html)).toContain("|Invite screen|Development|1 change|");
    page.thing = { kind: "node", id: "invite" };
    const beside = draw({ files });
    page.thing = null;
    expect(beside).not.toContain('data-slot="thing-card-picture"');
    expect(wordsOf(beside)).toContain("|Invite screen|1 change|");
  });

  it("say how many of an account's rules changed, link to its page, and have no Undo", () => {
    const rule = () => did({ tool: "change_plugin_rules", text: "Changed what agents may do", item: { kind: "account", id: "acc-slack", change: "changed", name: "Acme Slack" } });
    const html = draw({ done: [rule(), rule()] });
    expect(wordsOf(html)).toContain("|Acme Slack|Agent rules|2 changes|");
    expect(html).toMatch(/<a [^>]*href="[^"]*\/plugins\/accounts\/acc-slack/);
    expect(html.match(/data-change-card/g)).toHaveLength(1);
    expect(html).not.toContain("Undo");
  });

  it("show the first four of many, and how many more there are", () => {
    const many = (count: number) => ["plan.md", "send.ts", "a.ts", "b.ts", "c.ts", "d.ts", "e.ts"].slice(0, count).map((name) => changed(name === "plan.md" ? "plan" : name === "send.ts" ? "code" : name[0]!, `/Development/${name}`));
    expect(draw({ files: many(5) }).match(/data-change-card/g)).toHaveLength(5);
    const seven = draw({ files: many(7) });
    expect(seven.match(/data-change-card/g)).toHaveLength(4);
    expect(wordsOf(seven)).toContain("|3 more|");
  });

  it("stay where they are and say Undone after Undo", () => {
    setUndone("run-undone", ["plan"], true);
    const files = [changed("plan", "/Development/plan.md")];
    expect(wordsOf(draw({ files, runId: "run-undone" }))).toContain("|plan.md|Undone|");
    expect(wordsOf(draw({ files, runId: "run-other" }))).not.toContain("Undone");
    setUndone("run-undone", ["plan"], false);
    expect(wordsOf(draw({ files, runId: "run-undone" }))).not.toContain("Undone");
  });

  it("have no words, keys or buttons left to keep or rewind a change", () => {
    const html = draw({ files: [changed("plan", "/Development/plan.md"), changed("code", "/Development/send.ts")], done: [did({ tool: "restore_version", text: "Restored plan.md to version 2", path: "/Development/plan.md", undo: { kind: "restore", nodeId: "plan", version: 3 } })] });
    expect(wordsOf(html)).toContain("|Restored plan.md to version 2|");
    expect(html).not.toMatch(/\bKeep\b|\bRewind\b|to review|⌥K|⌥Z/i);
  });
});

describe("what isn't there to open", () => {
  it("is named in one line, with no card, no link and no reason", () => {
    const html = draw({ files: [changed("plan", "/Development/plan.md")], paths: ["/Development/plan.md", "/Development/old/draft.md"] });
    expect(html.match(/data-change-card/g)).toHaveLength(1);
    expect(wordsOf(html)).toContain("|Also changed draft.md|");
    expect(wordsOf(html)).not.toMatch(/deleted|moved|hidden|can't open|no access/i);
  });

  it("leaves nothing at all when there is nothing for this reader", () => {
    // The server leaves out files in folders the reader can't open, and a hidden action parses to nothing.
    expect(parseDoneAction(1, { tool: "update_task", hidden: true })).toBeNull();
    expect(draw({})).toBe("");
  });
});
