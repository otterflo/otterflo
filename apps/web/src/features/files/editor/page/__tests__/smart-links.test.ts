import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { at, urlIn } from "@/lib/links";
import { IDS, itemsTree } from "@/features/chats/item-cards/fixtures";
import { createPageKit } from "../extensions";
import { findSmartLinks, MAX_PAGE_ITEMS, smartLinkKey, smartLinkMeta, smartLinkPlugin, SmartLinkStore, type LinkScope } from "../smart-link-plugin";

/*
 * Which parts of a page are drawn as links to the workspace's items, and when they show as
 * written (../smart-link-plugin.ts). The drawing itself is chat's mention, tested there.
 */

const ORIGIN = "https://app.acme.example";
const scope: LinkScope = {
  tree: itemsTree(),
  prefixes: new Set(["MKT"]),
  place: { origin: ORIGIN, slug: "acme" },
  filePath: "/Marketing/Tasks/MKT-1 Find 10 social media videos for marketing inspiration.md",
};
const PLAN = "/Marketing/campaigns/Launch plan.md";
const planKey = `node:${IDS.launchPlan}`;

const kit = createPageKit();
const docOf = (markdown: string) => kit.schema.nodeFromJSON(kit.manager.parse(markdown));
/** Each link found: the text it stands on, its item and its own words. */
const found = (markdown: string) => {
  const doc = docOf(markdown);
  return findSmartLinks(doc, scope).map((link) => [doc.textBetween(link.from, link.to), link.key, link.label]);
};

describe("which text is a link", () => {
  it("finds task IDs and paths in sentences, headings, lists and tables", () => {
    expect(found(`After MKT-4, follow ${PLAN}.`)).toEqual([
      ["MKT-4", "task:MKT-4", null],
      [PLAN, planKey, null],
    ]);
    expect(found("## Before MKT-2\n\n- [ ] MKT-3: draft\n- see /Marketing/campaigns/\n\n| Task |\n| --- |\n| MKT-5 |").map(([text]) => text)).toEqual([
      "MKT-2",
      "MKT-3",
      "/Marketing/campaigns/",
      "MKT-5",
    ]);
  });

  it("leaves what isn't the workspace's as text", () => {
    expect(found("COVID-19, /Marketing/campaigns/missing.md, https://acme.example/Marketing/campaigns, /pricing and /Marketing")).toEqual([]);
    expect(found("[Docs](https://acme.example/docs) and [gone](../campaigns/missing.md)")).toEqual([]);
    expect(found(`\`\`\`\nMKT-4 ${PLAN}\n\`\`\``)).toEqual([]);
  });

  it("finds a name written as code, whole", () => {
    expect(found(`\`MKT-4\` and \`${PLAN}\``)).toEqual([
      ["MKT-4", "task:MKT-4", null],
      [PLAN, planKey, null],
    ]);
    expect(found("\`git checkout MKT-4\`")).toEqual([]);
  });

  it("finds links to items, relative or whole, and keeps their own words", () => {
    const task = urlIn("acme", at.task({ id: "MKT-4", title: "Pick the winners" }), ORIGIN);
    const file = urlIn("acme", at.file({ id: IDS.launchPlan, name: "Launch plan.md" }), ORIGIN);
    expect(found(`[the plan](../campaigns/Launch%20plan.md), [Launch plan.md](${file}), [MKT-4 Pick the winners](${task}), [that task](${task})`)).toEqual([
      ["the plan", planKey, "the plan"],
      ["Launch plan.md", planKey, null],
      ["MKT-4 Pick the winners", "task:MKT-4", null],
      ["that task", "task:MKT-4", "that task"],
    ]);
    // An address on its own shows its item's name.
    expect(found(task)).toEqual([[task, "task:MKT-4", null]]);
    // One link, some of its words bold.
    expect(found("[the **launch** plan](../campaigns/Launch%20plan.md)")).toEqual([["the launch plan", planKey, "the launch plan"]]);
  });

  it("finds a name that runs through bold, and not one that is part of a word", () => {
    expect(found("**MKT-4** first")).toEqual([["MKT-4", "task:MKT-4", null]]);
    expect(found("**X**MKT-4")).toEqual([]);
  });

  it("looks up a limited number of items a page, every mention of each", () => {
    const many = Array.from({ length: MAX_PAGE_ITEMS + 5 }, (_, index) => `MKT-${index + 1}`).join(" ");
    expect(found(`${many} MKT-1`)).toHaveLength(MAX_PAGE_ITEMS + 1);
  });
});

describe("when a link shows as written", () => {
  const start = (markdown: string, editable = true) => {
    const store = new SmartLinkStore();
    let state = EditorState.create({ doc: docOf(markdown), plugins: [smartLinkPlugin(store, () => editable)] });
    const apply = (change: (tr: EditorState["tr"]) => EditorState["tr"]) => (state = state.apply(change(state.tr)));
    apply((tr) => smartLinkMeta(tr, { scope }));
    apply((tr) => smartLinkMeta(tr, { ready: new Set(["task:MKT-4", planKey]) }));
    /** The text under each link that is drawn now. */
    const drawn = () => {
      const { decorations } = smartLinkKey.getState(state)!;
      return decorations.find().filter((decoration) => decoration.from < decoration.to).map(({ from, to }) => state.doc.textBetween(from, to));
    };
    const select = (from: number, to = from) => apply((tr) => tr.setSelection(TextSelection.create(tr.doc, from, to)));
    return { apply, drawn, select, state: () => state };
  };
  // "See MKT-4 now": the ID is 5 to 10.
  const TEXT = "See MKT-4 now";

  it("draws only items that were read", () => {
    expect(start("MKT-4 and MKT-9").drawn()).toEqual(["MKT-4"]);
  });

  it("shows the one the caret touches, while the page is being edited", () => {
    const page = start(TEXT);
    page.select(7);
    expect(page.drawn()).toEqual(["MKT-4"]);
    page.apply((tr) => tr.setMeta("focus", {}));
    expect(page.drawn()).toEqual([]);
    page.select(4);
    expect(page.drawn()).toEqual(["MKT-4"]);
    page.select(10);
    expect(page.drawn()).toEqual([]);
    page.apply((tr) => tr.setMeta("blur", {}));
    expect(page.drawn()).toEqual(["MKT-4"]);
  });

  it("keeps links drawn in a selection over them, and shows one that holds the whole selection", () => {
    const page = start(TEXT);
    page.apply((tr) => tr.setMeta("focus", {}));
    page.select(2, 12);
    expect(page.drawn()).toEqual(["MKT-4"]);
    page.select(5, 10);
    expect(page.drawn()).toEqual([]);
    // Its address is being edited in the toolbar, which took the focus.
    page.apply((tr) => tr.setMeta("blur", {}));
    expect(page.drawn()).toEqual([]);
  });

  it("never shows them as written in a page only to read", () => {
    const page = start(TEXT, false);
    page.apply((tr) => tr.setMeta("focus", {}));
    page.select(7);
    expect(page.drawn()).toEqual(["MKT-4"]);
  });

  it("follows typing, and leaves the text itself alone", () => {
    const page = start(TEXT);
    page.apply((tr) => tr.setMeta("focus", {}));
    page.select(14);
    page.apply((tr) => tr.insertText(` ${PLAN}`));
    expect(page.drawn()).toEqual(["MKT-4"]);
    page.select(1);
    expect(page.drawn()).toEqual(["MKT-4", PLAN]);
    expect(page.state().doc.textContent).toBe(`${TEXT} ${PLAN}`);
  });
});
