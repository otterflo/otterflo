import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { node } from "@/test/fixtures";
import { comboboxFieldProps, comboboxOptionId } from "../combobox";
import { MentionList } from "../composer";

describe("picker accessibility", () => {
  it("points the field at its list and at the highlighted option while open", () => {
    expect(comboboxFieldProps("files", true, 1, 3)).toEqual({
      role: "combobox",
      "aria-haspopup": "listbox",
      "aria-autocomplete": "list",
      "aria-expanded": true,
      "aria-controls": "files",
      "aria-activedescendant": "files-option-1",
    });
    // Closed, or nothing to highlight: no dangling references.
    expect(comboboxFieldProps("files", false, 1, 3)).toMatchObject({ "aria-expanded": false, "aria-controls": undefined, "aria-activedescendant": undefined });
    expect(comboboxFieldProps("files", true, 0, 0)["aria-activedescendant"]).toBeUndefined();
  });

  it("gives every @ option the id the field names, and marks the highlighted one", () => {
    const plan = node({ id: "plan", name: "plan.md", parentId: "m", rootId: "m", path: "/Marketing/plan.md" });
    const brief = node({ id: "brief", name: "brief.md", parentId: "m", rootId: "m", path: "/Marketing/brief.md" });
    const html = renderToStaticMarkup(
      createElement(MentionList, {
        listId: "files",
        matches: [
          { node: plan, path: plan.path },
          { node: brief, path: brief.path },
        ],
        query: "",
        activeIndex: 1,
        loaded: true,
        onPick: () => {},
        folderOf: () => "Marketing",
      }),
    );
    expect(html).toContain('id="files" role="listbox"');
    expect(html).toMatch(new RegExp(`id="${comboboxOptionId("files", 0)}" role="option" aria-selected="false"`));
    expect(html).toMatch(new RegExp(`id="${comboboxOptionId("files", 1)}" role="option" aria-selected="true"`));
    // Options aren't tab stops: focus stays in the field.
    expect(html).not.toContain("<button");
    // Pages show without ".md" (W74).
    expect(html).toContain(">plan<");
    expect(html).not.toContain("plan.md");
  });
});
