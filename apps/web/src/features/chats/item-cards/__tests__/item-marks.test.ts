import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { markdownComponents, markdownElement } from "@/lib/markdown/renderer";
import { itemPlugins } from "../chat-items";
import { IDS, itemsTree } from "../fixtures";
import { namesIn } from "../item-marks";

/*
 * Where the rehype step says records are (../item-marks.ts), seen through the app's own parts,
 * which pass the marks on as data attributes: which lists are record lists, where each row's note
 * starts, ranges, what is a mention, what stays as written.
 */

const ORIGIN = "https://app.acme.example";
const place = { origin: ORIGIN, slug: "acme" };
const COMPACT = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";
const task = (n: number) => `${ORIGIN}/w/acme/tasks/MKT-${n}`;
const TASK = `${ORIGIN}/w/acme/tasks/MKT-1/find-10-social-media-videos`;
const FILE = `${ORIGIN}/w/acme/files/launch-plan-${COMPACT}`;

const parts = markdownComponents({ policy: { origins: [ORIGIN] }, base: ORIGIN });
const html = (text: string, prefixes: string[] = ["MKT"]) => renderToStaticMarkup(markdownElement(text, parts, itemPlugins(place, new Set(prefixes))));
const marks = (out: string, name: string) => [...out.matchAll(new RegExp(` ${name}="([^"]*)"`, "g"))].map((match) => match[1]!.replace(/&amp;/g, "&"));
/** Each note's text, tags taken out. */
const notes = (out: string) => [...out.matchAll(/data-record-note="">([\s\S]*?)<\/(?:span|div)><\/li>/g)].map((match) => match[1]!.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'"));

describe("record lists", () => {
  it("makes a list whose every item starts with a record link one record list, a row per item", () => {
    const out = html(`- [MKT-1](${TASK}) The videos are in.\n- [Launch plan.md](${FILE}): the plan moved.`);
    expect(marks(out, "data-record-list")).toEqual([""]);
    expect(marks(out, "data-record-row")).toEqual([TASK, FILE]);
    expect(marks(out, "data-record-key")).toEqual([`${TASK} ${FILE}`]);
    // The links that make rows aren't mentions.
    expect(marks(out, "data-item")).toEqual([]);
    expect(marks(out, "data-record")).toEqual(["row", "row"]);
  });

  it("keeps a list with any other kind of item a list, its record links mentions", () => {
    const out = html(`- [MKT-1](${TASK}) is first.\n- The press list moved.\n- See [Launch plan.md](${FILE}).`);
    expect(out).not.toContain("data-record");
    expect(marks(out, "data-item")).toEqual(["mention", "mention"]);
    // A checklist item isn't a record's either.
    expect(html(`- [ ] [MKT-1](${TASK})\n- [Launch plan.md](${FILE})`)).not.toContain("data-record-list");
  });

  it("works for numbered lists and loose lists", () => {
    expect(marks(html(`1. [MKT-1](${TASK})\n2. [Launch plan.md](${FILE})`), "data-record-row")).toEqual([TASK, FILE]);
    const loose = html(`- [MKT-1](${TASK}) The videos are in.\n\n  Two more to go.\n\n- [Launch plan.md](${FILE})`);
    expect(marks(loose, "data-record-row")).toEqual([TASK, FILE]);
    expect(loose).toContain('<div data-record-note=""><p class="text-sm leading-5">The videos are in.</p><p class="text-sm leading-5">Two more to go.</p></div>');
  });

  it("leaves other links alone: other workspaces, other sites, other pages", () => {
    const out = html(`- [Elsewhere](${ORIGIN}/w/acme-labs/tasks/MKT-1)\n- [Docs](https://acme.example/docs)\n- [Inbox](${ORIGIN}/w/acme/inbox)`);
    expect(out).not.toContain("data-record");
    expect(out).not.toContain("data-item");
    expect(out).toContain('target="_blank"');
  });
});

describe("notes", () => {
  it("starts each row's note after its link, without the dash or colon that joined them", () => {
    const out = html(
      [`- [MKT-1](${TASK}) – The videos are in.`, `- [MKT-2](${task(2)}): Waiting on **Sam**.`, `- [MKT-3](${task(3)}) - Done.`, `- [MKT-4](${task(4)})`].join("\n"),
    );
    expect(notes(out)).toEqual(["The videos are in.", "Waiting on Sam.", "Done."]);
    // The row without words has no note at all.
    expect(out).toContain(`data-record-row="${task(4)}"><span data-record-head=""><a`);
    expect(out).toMatch(/MKT-4<\/a><\/span><\/li>/);
  });

  it("keeps the note's own Markdown: a mention, a task key, a nested list", () => {
    const out = html(`- [MKT-1](${TASK}) See [Launch plan.md](${FILE}) and MKT-9.\n  - first\n  - second`);
    expect(marks(out, "data-item")).toEqual(["mention"]);
    expect(marks(out, "data-item-key")).toEqual(["MKT-9"]);
    expect(out).toMatch(/<div data-record-note="">See [\s\S]*<ul class="[^"]*">\n<li[^>]*>first<\/li>/);
    // A list inside a note is never a record list of its own.
    expect(marks(html(`- [MKT-1](${TASK}) Two parts:\n  - [MKT-2](${task(2)})\n  - [MKT-3](${task(3)})`), "data-record-list")).toEqual([""]);
  });
});

describe("ranges", () => {
  it("makes two task links of one team joined by an en dash or a hyphen one row", () => {
    for (const dash of ["–", "-"]) {
      const out = html(`- [MKT-2](${task(2)}) ${dash} [MKT-5](${task(5)}) Each checks one team's docs.\n- [MKT-9](${task(9)})`);
      expect(marks(out, "data-record-row")).toEqual([task(2), task(9)]);
      expect(marks(out, "data-record-end")).toEqual([task(5)]);
      expect(marks(out, "data-record")).toEqual(["row", "end", "row"]);
      expect(notes(out)).toEqual(["Each checks one team's docs."]);
    }
  });

  it("reads anything else as a row and a mention in its note", () => {
    // Backwards, another team's, or a file: not a range.
    for (const second of [task(1), `${ORIGIN}/w/acme/tasks/FIN-5`, FILE]) {
      const out = html(`- [MKT-2](${task(2)}) – [the other](${second}) too\n- [MKT-9](${task(9)})`, ["MKT", "FIN"]);
      expect(marks(out, "data-record-end")).toEqual([]);
      expect(marks(out, "data-item")).toEqual(["mention"]);
    }
  });

  it("counts each task in a range toward the cap", () => {
    // 12 tasks in the range, and 9 more rows: 21 is past 20, so the list stays a list.
    const rows = Array.from({ length: 9 }, (_, index) => `- [MKT-${30 + index}](${task(30 + index)})`);
    const out = html([`- [MKT-1](${task(1)}) – [MKT-12](${task(12)})`, ...rows].join("\n"));
    expect(out).not.toContain("data-record-list");
  });
});

describe("a record link alone in its paragraph", () => {
  it("becomes a list of one row; lines that are each one link, a row each", () => {
    const one = html(`I found it:\n\n[MKT-1 Find 10 social media videos](${TASK})`);
    expect(marks(one, "data-record-row")).toEqual([TASK]);
    expect(one).toContain("<ul");
    expect(marks(html(`[MKT-1](${TASK})\n[Launch plan.md](${FILE})`), "data-record-row")).toEqual([TASK, FILE]);
    // A line with words too makes them all mentions.
    expect(marks(html(`[MKT-1](${TASK})\nand [Launch plan.md](${FILE})`), "data-item")).toEqual(["mention", "mention"]);
  });
});

describe("open by default", () => {
  it("opens the one row of an answer that has exactly one", () => {
    expect(marks(html(`Done:\n\n- [MKT-1](${TASK}) The videos are in.`), "data-record-open")).toEqual([""]);
    expect(marks(html(`[MKT-1](${TASK})`), "data-record-open")).toEqual([""]);
    expect(marks(html(`- [MKT-2](${task(2)}) – [MKT-5](${task(5)})`), "data-record-open")).toEqual([""]);
    expect(marks(html(`- [MKT-1](${TASK})\n- [Launch plan.md](${FILE})`), "data-record-open")).toEqual([]);
    expect(marks(html(`- [MKT-1](${TASK})\n\nAnd:\n\n- [Launch plan.md](${FILE})`), "data-record-open")).toEqual([]);
  });
});

describe("mentions and fallbacks for agents that don't link", () => {
  it("makes a link inside a sentence a mention", () => {
    const out = html(`It's [MKT-1 Find 10 social media videos](${TASK}), in [Launch plan.md](${FILE}).`);
    expect(marks(out, "data-item")).toEqual(["mention", "mention"]);
    expect(out).not.toContain("data-record");
  });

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
  it("marks at most 20 records in an answer, in reading order", () => {
    const keys = Array.from({ length: 25 }, (_, index) => `MKT-${index + 1}`);
    const out = html(`${keys.join(", ")}.\n\n[MKT-1](${TASK})`);
    expect(marks(out, "data-item-key")).toEqual(keys.slice(0, 20));
    expect(out).toContain("MKT-21, MKT-22");
    expect(out).not.toContain("data-record");
  });

  it("makes a list a record list only when all of it fits", () => {
    const list = (n: number) => Array.from({ length: n }, (_, index) => `- [MKT-${index + 1}](${task(index + 1)})`).join("\n");
    expect(marks(html(list(20)), "data-record-row")).toHaveLength(20);
    const over = html(list(21));
    expect(over).not.toContain("data-record");
    expect(marks(over, "data-item")).toHaveLength(20);
  });
});

describe("mentions only, as in a task's comments", () => {
  const comment = (text: string) => renderToStaticMarkup(markdownElement(text, parts, itemPlugins(place, new Set(["MKT"]), { lists: false, tree: itemsTree() })));

  it("keeps lists as they were written, their links mentions", () => {
    const out = comment(`- [MKT-1](${TASK})\n- [Launch plan.md](${FILE})`);
    expect(out).not.toContain("data-record");
    expect(marks(out, "data-item")).toEqual(["mention", "mention"]);
  });

  it("finds paths in sentences, and an ID inside a path is the path's", () => {
    const out = comment("Done, see /Marketing/campaigns/Launch plan.md and MKT-2.");
    expect(marks(out, "data-item-path")).toEqual(["/Marketing/campaigns/Launch plan.md"]);
    expect(marks(out, "data-item-key")).toEqual(["MKT-2"]);
    const path = "/Marketing/Tasks/MKT-1 Find 10 social media videos for marketing inspiration.md";
    expect(namesIn(path, new Set(["MKT"]), itemsTree())).toEqual([{ start: 0, end: path.length, path, nodeId: IDS.taskFile }]);
  });
});
