import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KbdPlatformProvider } from "@otterflo/ui/components/kbd";
import { TooltipProvider } from "@otterflo/ui/components/tooltip";
import { PARTS_BOARDS } from "../parts";

interface Control {
  tag: string;
  /** What a screen reader calls it. */
  name: string;
  /** The link or button it lies in, which no control may. */
  inside: string | null;
}

/** The links, buttons, fields and switches in the markup. */
function controlsOf(html: string): Control[] {
  const controls: Control[] = [];
  const open: { control: Control | null; hidden: boolean; label: boolean }[] = [];
  const hear = (words: string) => {
    if (open.some(({ hidden }) => hidden)) return;
    for (const { control } of open) if (control) control.name += words;
  };
  for (const [, end, tag, attributes = "", alone, text] of html.matchAll(/<(\/?)([\w-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    if (text) hear(text);
    else if (end) open.pop();
    else {
      const hidden = attributes.includes('aria-hidden="true"');
      const label = /aria-label="([^"]*)"/.exec(attributes)?.[1] ?? "";
      const isControl = !hidden && (/^(a|button|input|textarea|select)$/.test(tag!) || /role="(switch|radio|checkbox|tab)"/.test(attributes));
      const around = open.findLast(({ control }) => control)?.control;
      // A switch or a box takes its name from the words of the label around it.
      const control = isControl ? { tag: tag!, name: label || (open.some((each) => each.label) ? "label" : ""), inside: around ? around.name || around.tag : null } : null;
      if (control) controls.push(control);
      else if (label && !hidden) hear(label);
      if (!alone) open.push({ control, hidden, label: tag === "label" });
    }
  }
  return controls;
}

const boards = PARTS_BOARDS.map(({ title, board }) => ({
  title,
  html: renderToStaticMarkup(
    createElement(KbdPlatformProvider, { platform: "mac", children: createElement(TooltipProvider, null, createElement(board)) }),
  ),
}));

describe.each(boards)("$title", ({ html }) => {
  const controls = controlsOf(html);

  it("has no link or button inside another", () => {
    expect(controls.filter(({ inside }) => inside !== null)).toEqual([]);
  });

  it("names every link, button and field", () => {
    expect(controls.filter(({ name }) => name.trim() === "")).toEqual([]);
  });
});

describe("the gallery", () => {
  const html = boards.map((board) => board.html).join("");

  it("shows every part", () => {
    const parts = [
      ["panel-heading", "panel-new", "panel-row", "row-button", "team-box", "team-box-head", "team-box-row"],
      ["panel-item", "fold-row", "drop-row", "change-picture"],
      ["list-row", "open-row", "state-line", "steps", "fact-list", "fact", "ask-button"],
      ["rule-picker", "rule-row"],
      ["start-card", "setup-row", "connect-cards", "connect-card"],
      ["page-header", "crumbs", "header-time", "page-title", "section-title", "detail-line", "changed-bar", "page-body", "thing-head"],
      ["tag", "halftone-sea", "badge", "button", "choice-button", "segmented", "switch", "tabs"],
      ["thing-card", "thing-card-menu", "card", "soft-panel", "avatar", "otter-face", "day-line", "pointable", "ask-here", "question-chip", "empty-state"],
    ].flat();
    expect(parts.filter((part) => !html.includes(`data-slot="${part}"`))).toEqual([]);
  });

  it("puts one page together: a side panel, a chat and the page they are about", () => {
    const page = boards[0]!.html;
    const order = ['data-slot="panel-new"', 'data-slot="team-box"', 'data-slot="thing-card"', 'data-slot="page-title"', 'data-slot="card"'].map((part) => page.indexOf(part));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(page.match(/data-slot="page-header"/g)).toHaveLength(2);
  });
});
