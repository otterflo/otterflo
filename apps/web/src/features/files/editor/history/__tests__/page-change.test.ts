import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { createPageKit } from "../../page/extensions";
import { pageChange, wholePage, type PageChange } from "../page-change";

/* A change to a page, drawn as the page: what went and what came where it was, the rest folded. */

const kit = createPageKit();

const SIGN: Record<string, string> = { removed: "- ", added: "+ " };

/** The words of a line: [-taken out-] and {+put in+}, bold in stars, a link with where it goes. */
function wordsOf(node: JSONContent): string {
  return (node.content ?? [])
    .map(({ type, text, marks = [], attrs }) => {
      const kinds = marks.map((mark) => mark.type);
      let said = type === "text" ? text! : type === "hardBreak" ? "⏎" : `<${String(attrs?.src ?? attrs?.raw ?? type)}>`;
      if (kinds.includes("bold")) said = `**${said}**`;
      const link = marks.find((mark) => mark.type === "link");
      if (link) said = `${said}(${String(link.attrs?.href)})`;
      return kinds.includes("went") ? `[-${said}-]` : kinds.includes("came") ? `{+${said}+}` : said;
    })
    .join("");
}

/** The page in lines, with "-" and "+" before the blocks that went and came. */
function drawn(node: JSONContent, indent = ""): string[] {
  const sign = SIGN[String(node.attrs?.change)] ?? "  ";
  const inside = (more = "") => (node.content ?? []).flatMap((child) => drawn(child, indent + more));
  /** An item's own line begins with its marker. */
  const item = (marker: string) => inside().map((line, index) => (index === 0 ? `${sign === "  " ? line.slice(0, 2) : sign}${indent}${marker} ${line.slice(2 + indent.length)}` : `${sign === "  " ? line.slice(0, 2) : sign}  ${line.slice(2)}`));
  switch (node.type) {
    case "doc":
      return inside();
    case "heading":
      return [`${sign}${indent}${"#".repeat(Number(node.attrs!.level))} ${wordsOf(node)}`];
    case "paragraph":
      return [`${sign}${indent}${wordsOf(node)}`];
    case "listItem":
      return item(node.attrs?.number === undefined ? "•" : `${String(node.attrs.number)}.`);
    case "taskItem":
      return item(node.attrs?.checked ? "[x]" : "[ ]");
    case "codeBlock": {
      const lines = String(node.attrs?.lines ?? "");
      return wordsOf(node)
        .split("\n")
        .map((line, index) => `${lines[index] ? `${lines[index]} ` : sign}${indent}\`${line}`);
    }
    case "tableRow":
      return [`${sign}${indent}${(node.content ?? []).map((cell) => (cell.content ?? []).map((line) => `${(SIGN[String(cell.attrs?.change)] ?? SIGN[String(line.attrs?.change)] ?? "").trim()}${wordsOf(line)}`).join(" ")).join(" | ")}`];
    case "fold":
      return [`  ${indent}… ${String(node.attrs!.label)}`];
    case "blockquote":
    case "callout":
      return [`${sign}${indent}> ${node.type}`, ...inside("  ")];
    case "horizontalRule":
      return [`${sign}${indent}---`];
    case "rawBlock":
      return [`${sign}${indent}<${String(node.attrs!.raw)}>`];
    default: {
      // A list says its own sign on each of its items.
      const lines = inside();
      return sign === "  " ? lines : lines.map((line) => `${sign}${line.slice(2)}`);
    }
  }
}

const lines = (change: PageChange | null) => (change ? drawn(change.doc) : null);
const change = (before: string, after: string) => lines(pageChange(before, after, kit));
const behind = (before: string, after: string) => pageChange(before, after, kit)!.folded.map((nodes) => nodes.flatMap((node) => drawn(node)));

const PAGE = `# Website words

## Hero

Invoices that send themselves.

Start free. No card.

## Features

Four blocks under the hero. Each has a heading, two sentences and one number.

### Invoices that get paid

Send an invoice in under a minute from your phone or laptop. Reminders go out 3 days before and after the due date, so you never have to chase. 11 days sooner, on average.

### Expenses that sort themselves

Snap a receipt and Acme matches it to the bank transaction, with a tax category already picked. 92% of receipts matched without typing.

## Pricing

One price for everyone.

It is $12 a month.

## FAQ

Can I stop at any time?

Yes.
`;

describe("a change to a page", () => {
  it("stands in the page: words in their line, lines written anew in red and green, the rest folded by its sections", () => {
    const after = PAGE.replace(", two sentences and one number.", " and text.")
      .replace(/Send an invoice in under[^\n]+/, "Send one from your phone.")
      .replace(/Snap a receipt and[^\n]+/, "Snap a receipt. Acme finds the matching payment.");
    expect(change(PAGE, after)).toEqual([
      "  … Hero, not in this change",
      "  ## Features",
      "  Four blocks under the hero. Each has a heading[-, two sentences-] and [-one number-]{+text+}.",
      "  ### Invoices that get paid",
      "- Send an invoice in under a minute from your phone or laptop. Reminders go out 3 days before and after the due date, so you never have to chase. 11 days sooner, on average.",
      "+ Send one from your phone.",
      "  ### Expenses that sort themselves",
      "- Snap a receipt and Acme matches it to the bank transaction, with a tax category already picked. 92% of receipts matched without typing.",
      "+ Snap a receipt. Acme finds the matching payment.",
      "  … Pricing and FAQ, not in this change",
    ]);
    expect(behind(PAGE, after)).toEqual([
      ["  # Website words", "  ## Hero", "  Invoices that send themselves.", "  Start free. No card."],
      ["  ## Pricing", "  One price for everyone.", "  It is $12 a month.", "  ## FAQ", "  Can I stop at any time?", "  Yes."],
    ]);
  });

  it("keeps the headings over a change in view, and only those", () => {
    expect(change(PAGE, PAGE.replace("It is $12 a month.", "It is $10 a month."))).toEqual(["  … Hero and Features, not in this change", "  ## Pricing", "  One price for everyone.", "  It is [-$12-]{+$10+} a month.", "  … FAQ, not in this change"]);
    expect(change(PAGE, PAGE.replace("92% of receipts matched without typing.", "95% of receipts matched without typing."))?.slice(0, 4)).toEqual([
      "  … Hero, not in this change",
      "  ## Features",
      "  … Invoices that get paid, not in this change",
      "  ### Expenses that sort themselves",
    ]);
  });

  it("says where a folded part is when it has no headings", () => {
    const text = Array.from({ length: 12 }, (_, index) => `Line ${index + 1} of a letter that has no headings in it.`);
    const after = text.map((line, index) => (index === 5 ? line.replace("letter", "note") : line));
    expect(change(text.join("\n\n"), after.join("\n\n"))).toEqual(["  … The start of the page, not in this change", "  Line 6 of a [-letter-]{+note+} that has no headings in it.", "  … The rest of the page, not in this change"]);
    const headed = `# Notes\n\n## Monday\n\n${text.join("\n\n")}`;
    expect(change(headed, headed.replace("Line 1 of a letter", "Line 1 of a note").replace("Line 9 of a letter", "Line 9 of a note"))).toEqual([
      "  # Notes",
      "  ## Monday",
      "  Line 1 of a [-letter-]{+note+} that has no headings in it.",
      "  … More of this section, not in this change",
      "  Line 9 of a [-letter-]{+note+} that has no headings in it.",
      "  … The rest of the page, not in this change",
    ]);
  });

  it("names three sections of many", () => {
    const sections = ["Plan", "People", "Money", "Dates", "Risks"].map((name) => `## ${name}\n\n${name} are written here.\n\nAnd a second line.`).join("\n\n");
    expect(change(`${sections}\n\nThe end.`, `${sections}\n\nThe very end.`)?.[0]).toBe("  … Plan, People and 2 more, not in this change");
  });

  it("is nothing when only the writing of the Markdown changed", () => {
    expect(change("# Plan\n\nShip **it** on *Friday*.\n\n```js\nx\n```\n", "# Plan\n\n\nShip __it__ on _Friday_.\n\n~~~js\nx\n~~~\n")).toBeNull();
    expect(change("One.\n", "One.\n\n<!-- seen by nobody -->\n")).toBeNull();
  });

  it("is the page itself when nobody knows what was there before", () => {
    expect(lines(wholePage("# Plan\n\nShip it.\n", kit))).toEqual(["  # Plan", "  Ship it."]);
    expect(lines(wholePage("", kit))).toEqual(["  "]);
  });
});

describe("words in a line", () => {
  it("that were set another way, or link somewhere else, are other words", () => {
    expect(change("Ship it on Friday.", "Ship it on **Friday**.")).toEqual(["  Ship it on [-Friday-]{+**Friday**+}."]);
    expect(change("Read [the plan](a.md) first.", "Read [the plan](b.md) first.")).toEqual(["  Read [-the plan(a.md)-]{+the plan(b.md)+} first."]);
  });

  it("keep their line when it only got longer, or shorter", () => {
    const more = "Everyone who has a pull request open has until Thursday at noon to merge it, and then the branch is closed until the release is out.";
    expect(change("We ship on Friday.", `We ship on Friday. ${more}`)).toEqual([`  We ship on Friday. {+${more}+}`]);
    expect(change("We ship the app on Friday", "We ship on Friday")).toEqual(["  We ship [-the app-] on Friday"]);
    expect(change("for now, done", "done")).toEqual(["  [-for now,-] done"]);
  });

  it("have an image between them as one of their own", () => {
    expect(change("See ![shot](a.png) here, on the left.", "See ![shot](b.png) here, on the left.")).toEqual(["  See [-<a.png>-]{+<b.png>+} here, on the left."]);
  });

  it("stay a line when only the spaces between them changed", () => {
    expect(change("One two three.\n\nFour.", "One  two three.\n\nFive.")).toEqual(["  One  two three.", "- Four.", "+ Five."]);
  });
});

describe("lists", () => {
  const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");

  it("show the items that changed", () => {
    expect(change(list(["Milk", "Fresh bread", "Eggs", "Tea"]), list(["Milk", "Fresh rye bread", "Eggs", "Salt"]))).toEqual(["  • Milk", "  • Fresh {+rye+} bread", "  • Eggs", "- • Tea", "+ • Salt"]);
  });

  it("show a to-do that was ticked as it was and as it is", () => {
    expect(change("- [ ] Write it\n- [ ] Send it\n", "- [x] Write it\n- [ ] Send it\n")).toEqual(["- [ ] Write it", "+ [x] Write it", "  [ ] Send it"]);
  });

  it("keep their numbers: an item that went the one it had", () => {
    expect(change("3. One\n4. Two\n5. Three\n", "3. One\n4. Three\n5. Four\n")).toEqual(["  3. One", "- 4. Two", "  4. Three", "+ 5. Four"]);
  });

  it("fold what is far from a change when they are long", () => {
    const items = Array.from({ length: 20 }, (_, index) => `Thing number ${index + 1}`);
    const after = items.map((item, index) => (index === 9 ? "Thing number ten" : item));
    expect(change(list(items), list(after))).toEqual(["  … 8 items, not in this change", "  • Thing number 9", "  • Thing number [-10-]{+ten+}", "  • Thing number 11", "  … 9 items, not in this change"]);
  });

  it("follow a list inside an item", () => {
    expect(change("- Plan\n  - Write\n  - Send\n- Ship\n", "- Plan\n  - Write\n  - Send it out\n- Ship\n")).toEqual(["  • Plan", "    • Write", "    • Send {+it out+}", "  • Ship"]);
  });

  it("leave a bullet nobody wrote at out of it", () => {
    expect(change("- One\n-\n", "- One\n- Two\n")).toEqual(["  • One", "+ • Two"]);
  });
});

describe("tables, code and the rest", () => {
  const table = (rows: string[][]) => [rows[0]!, rows[0]!.map(() => "---"), ...rows.slice(1)].map((row) => `| ${row.join(" | ")} |`).join("\n");

  it("show a cell that changed, a row that came and one that went where they stand", () => {
    const before = table([["Part", "Count"], ["Bolt", "4"], ["Nut", "6"], ["Screw", "8"]]);
    const after = table([["Part", "Count"], ["Bolt", "5"], ["Screw", "8"], ["Washer", "2"]]);
    expect(change(before, after)).toEqual(["  Part | Count", "  Bolt | -4 +5", "- Nut | 6", "  Screw | 8", "+ Washer | 2"]);
  });

  it("show a column that came and one that went", () => {
    const before = table([["Part", "Count"], ["Bolt", "4"], ["Nut", "6"]]);
    const after = table([["Part", "Price"], ["Bolt", "$1"], ["Nut", "$2"]]);
    expect(change(before, after)).toEqual(["  Part | -Count | +Price", "  Bolt | -4 | +$1", "  Nut | -6 | +$2"]);
  });

  it("fold the rows of a long one that nobody changed, under its header", () => {
    const rows = Array.from({ length: 12 }, (_, index) => [`Part ${index + 1}`, String(index)]);
    const before = table([["Part", "Count"], ...rows]);
    const after = before.replace("| Part 6 | 5 |", "| Part 6 | 50 |");
    expect(change(before, after)).toEqual(["  Part | Count", "  Part 5 | 4", "  Part 6 | -5 +50", "  Part 7 | 6", "  … 9 rows, not in this change"]);
    expect(behind(before, after)[0]!.slice(0, 2)).toEqual(["  Part | Count", "  Part 1 | 0"]);
  });

  it("show the lines of code that changed", () => {
    expect(change("```js\nconst a = 1;\nrun(a);\n```\n", "```js\nconst a = 2;\nrun(a);\nstop();\n```\n")).toEqual(["- `const a = 1;", "+ `const a = 2;", "  `run(a);", "+ `stop();"]);
  });

  it("show what is in a quote and a callout, and another kind of callout as another one", () => {
    expect(change("> Never stop.\n>\n> Ever.\n", "> Never stop now.\n>\n> Ever.\n")).toEqual(["  > blockquote", "    Never stop {+now+}.", "    Ever."]);
    expect(change("> [!NOTE]\n> Mind the gap.\n", "> [!WARNING]\n> Mind the gap.\n")).toEqual(["- > callout", "    Mind the gap.", "+ > callout", "    Mind the gap."]);
  });

  it("show another kind of block as one that went and one that came", () => {
    expect(change("Plan\n", "## Plan\n")).toEqual(["- Plan", "+ ## Plan"]);
    expect(change("One.\n\nTwo.\n", "One.\n\n---\n\nTwo.\n")).toEqual(["  One.", "+ ---", "  Two."]);
  });
});

describe("a very long change", () => {
  it("shows a part of it, and the rest when it is asked for", () => {
    const text = (word: string) => Array.from({ length: 900 }, (_, index) => `## Part ${index}\n\nThis ${word} is number ${index}.`).join("\n\n");
    const start = performance.now();
    const page = pageChange(text("line"), text("sentence"), kit)!;
    expect(performance.now() - start).toBeLessThan(4_000);
    expect(page.doc.content).toHaveLength(401);
    expect(page.doc.content!.at(-1)).toMatchObject({ type: "fold", attrs: { label: "The rest of this change", rest: true } });
    expect(page.folded.at(-1)).toHaveLength(1_400);
  });
});
