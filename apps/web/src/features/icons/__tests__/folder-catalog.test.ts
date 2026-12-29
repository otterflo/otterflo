import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { searchFolderIcons } from "../folder-catalog";
import { IconPickerPanel } from "../icon-picker";
import { ICON_COLOR_KEYS, ICON_COLORS, ICON_NAMES } from "../icon-set";

describe("a folder's icons to pick from", () => {
  it("offers all three choices, every color and every icon once", () => {
    const picker = renderToStaticMarkup(createElement(IconPickerPanel, { value: null, folder: true, onPick: () => {} }));
    for (const tab of ["Emoji", "Icons", "Upload"]) {
      expect(picker).toContain(`>${tab}</button>`);
    }
    for (const key of ICON_COLOR_KEYS) {
      expect(picker).toContain(`aria-label="${ICON_COLORS[key].label}"`);
    }
    const names = [...picker.matchAll(/data-name="([a-z0-9-]+)"/g)].map((match) => match[1]);
    expect(names).toHaveLength(136);
    expect(new Set(names).size).toBe(136);
    for (const name of ICON_NAMES) {
      expect(names).toContain(name);
    }
  });

  it("groups them by the kind of team", () => {
    expect(searchFolderIcons("").map(({ title, icons }) => [title, icons.length])).toEqual([
      ["Teams", 16], ["Growth & marketing", 12], ["Engineering", 12], ["Revenue & success", 12],
      ["AI & data", 12], ["Product & creative", 12], ["Finance & people", 12], ["Operations & risk", 12],
      ["Industries", 12], ["More", 24],
    ]);
  });

  it.each([
    ["Sales", "chart"], ["Legal", "scales"], ["Engineering", "code"], ["development", "code"], ["Human resources", "people"],
    ["healthcare", "medical"], ["medical", "medical"], ["Retail", "bag"], ["E-commerce", "bag"], ["Education", "cap"],
    ["Search engine optimization", "seo"], ["AEO", "aeo"], ["Answer engine optimization", "aeo"],
    ["gtm", "gtm"], ["go-to-market", "gtm"], ["back-end", "backend"], ["FRONT END", "frontend"],
    ["Backend", "backend"], ["fp&a", "fpa"], ["UI", "ui"], ["DevOps", "devops"], ["RevOps", "rev-ops"],
    ["real estate", "building"], ["design palette", "palette"],
  ])("finds them by team, industry or symbol for %s", (query, expected) => {
    expect(searchFolderIcons(query)[0]?.icons[0]?.[0]).toBe(expected);
  });
});
