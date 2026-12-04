import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { markdownComponents, markdownElement } from "@/lib/markdown/renderer";
import { itemPlugins } from "../chat-items";

/*
 * Where the rehype step says an item may be (../item-marks.ts), seen through the app's own parts,
 * which pass the marks on as data attributes: what is a card, what is a chip, what stays as written.
 */

const ORIGIN = "https://app.acme.example";
const place = { origin: ORIGIN, slug: "acme" };
const COMPACT = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";
const TASK = `${ORIGIN}/w/acme/tasks/MKT-1/find-10-social-media-videos`;
const FILE = `${ORIGIN}/w/acme/files/launch-plan-${COMPACT}`;

const parts = markdownComponents({ policy: { origins: [ORIGIN] }, base: ORIGIN });
const html = (text: string, prefixes: string[] = ["MKT"]) => renderToStaticMarkup(markdownElement(text, parts, itemPlugins(place, new Set(prefixes))));
const marks = (out: string, name: string) => [...out.matchAll(new RegExp(`${name}="([^"]*)"`, "g"))].map((match) => match[1]);

describe("card or chip, by where the link stands", () => {
  it("makes a link alone in its paragraph a card, its paragraph a block", () => {
    const out = html(`I found it:\n\n[MKT-1 Find 10 social media videos](${TASK})`);
    expect(marks(out, "data-item")).toEqual(["card"]);
    expect(out).toContain('<p class="text-sm leading-5" data-item-holder="">');
  });

  it("makes a link inside a sentence a chip", () => {
    const out = html(`It's [MKT-1 Find 10 social media videos](${TASK}), in [Launch plan.md](${FILE}).`);
    expect(marks(out, "data-item")).toEqual(["chip", "chip"]);
    expect(out).not.toContain("data-item-holder");
  });

  it("makes each link on a line of its own a card", () => {
    const out = html(`[MKT-1 Find 10 social media videos](${TASK})\n[Launch plan.md](${FILE})`);
    expect(marks(out, "data-item")).toEqual(["card", "card"]);
    // A line with words too makes them all chips.
    expect(marks(html(`[MKT-1](${TASK})\nand [Launch plan.md](${FILE})`), "data-item")).toEqual(["chip", "chip"]);
  });

  it("makes a list item that is one link a card; its bullet goes, a number stays", () => {
    const bullets = html(`- [MKT-1](${TASK})\n- [Launch plan.md](${FILE})\n- See [MKT-1](${TASK}) first`);
    expect(marks(bullets, "data-item")).toEqual(["card", "card", "chip"]);
    expect(marks(bullets, "data-item-holder")).toEqual(["ul", "ul"]);
    const loose = html(`1. [MKT-1](${TASK})\n\n2. [Launch plan.md](${FILE})`);
    expect(marks(loose, "data-item")).toEqual(["card", "card"]);
    expect(marks(loose, "data-item-holder")).toEqual(["ol", "", "ol", ""]);
  });

  it("leaves other links alone: other workspaces, other sites, other pages", () => {
    const out = html(
      `[Elsewhere](${ORIGIN}/w/acme-labs/tasks/MKT-1)\n\n[Docs](https://acme.example/docs)\n\n[Inbox](${ORIGIN}/w/acme/inbox)`,
    );
    expect(out).not.toContain("data-item");
    expect(out).toContain('target="_blank"');
  });
});

describe("fallbacks for agents that don't link", () => {
  it("marks task keys with a team's prefix in running text, not in links or code blocks", () => {
    const out = html(`It's MKT-1, after FIN-2.\n\n[MKT-2 notes](https://acme.example/MKT-2)\n\n\`\`\`\nMKT-3\n\`\`\``);
    expect(marks(out, "data-item-key")).toEqual(["MKT-1"]);
    expect(out).toContain('It&#x27;s <span data-item-key="MKT-1">MKT-1</span>, after FIN-2.');
  });

  it("marks inline code that is a path or a task key", () => {
    const out = html("It's `MKT-1`, in `/Marketing/tasks/MKT-1 Find 10 social media videos for marketing inspiration.md`, not `npm test`.");
    expect(marks(out, "data-item-key")).toEqual(["MKT-1"]);
    expect(marks(out, "data-item-path")).toEqual(["/Marketing/tasks/MKT-1 Find 10 social media videos for marketing inspiration.md"]);
  });

  it("marks no key before the workspace's teams are known", () => {
    expect(html("It's MKT-1.", [])).not.toContain("data-item");
  });
});

describe("the cap", () => {
  it("marks at most 20 items in an answer, in reading order", () => {
    const keys = Array.from({ length: 25 }, (_, index) => `MKT-${index + 1}`);
    const out = html(`${keys.join(", ")}.\n\n[MKT-1](${TASK})`);
    expect(marks(out, "data-item-key")).toEqual(keys.slice(0, 20));
    expect(out).toContain("MKT-21, MKT-22");
    expect(marks(out, "data-item")).toEqual([]);
  });
});
