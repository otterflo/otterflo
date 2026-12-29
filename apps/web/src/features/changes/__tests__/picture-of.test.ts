import { describe, expect, it } from "vitest";
import type { Change } from "../change";
import { filesPicture, pictureOf, routinePicture, wordsOfChange, type Pictured, type Picture } from "../picture-of";
import { sheetCount } from "../picture-sheet";

/*
 * What a change looks like, small: a few words, at most five lines or rows, and how much more
 * there is. Plain data for the shared picture, made from the text before it and the text after it.
 */

const file = (path: string, more: Partial<Pictured> = {}): Pictured => ({ nodeId: "n1", path, kind: "changed", from: 1, to: 2, ...more });
const PAGE = "/Marketing/launch.md";
const TASK = "/Development/tasks/DEV-12 Fix the login page.md";
const SHEET = "/Development/bugs.csv";
const CODE = "/Development/src/login.ts";

const changed = (path: string, before: string, after: string, names?: (ref: string) => string | null) => pictureOf(file(path), { before, after }, { nameOf: names });
const made = (path: string, after: string) => pictureOf(file(path, { kind: "made", from: null, to: 1 }), { before: null, after });

/** A picture of words as one text: [-taken out-] and {+put in+}. */
function said(picture: Picture | null): string {
  if (picture?.kind !== "words" || !("parts" in picture)) throw new Error(`Expected words, got ${JSON.stringify(picture)}`);
  const words = picture.parts.map(({ text, mark }) => (mark === "removed" ? `[-${text}-]` : mark === "added" ? `{+${text}+}` : text)).join("");
  return picture.more ? `${words} (${picture.more} more)` : words;
}
/** A picture of lines, each with its sign. */
function lines(picture: Picture | null): string[] {
  if (picture?.kind !== "lines") throw new Error(`Expected lines, got ${JSON.stringify(picture)}`);
  const all = picture.lines.map(({ text, mark, heading }) => `${mark === "added" ? "+" : mark === "removed" ? "-" : " "} ${heading ? "# " : ""}${text}`);
  return picture.more ? [...all, `${picture.more} more`] : all;
}
const blocks = (...texts: string[]) => `${texts.join("\n\n")}\n`;

describe("a page", () => {
  it("shows the line that changed, with its words", () => {
    expect(said(changed(PAGE, blocks("# Launch", "Start with the bug", "Then the rest."), blocks("# Launch", "Start with the **customer**", "Then the rest.")))).toBe("Start with the [-bug-]{+customer+}");
  });

  it("shows one new line, and one that went, on its own", () => {
    expect(said(changed(PAGE, blocks("# Launch", "One plan."), blocks("# Launch", "One plan.", "Your notes are back")))).toBe("{+Your notes are back+}");
    expect(said(changed(PAGE, blocks("# Launch", "One plan.", "Old words"), blocks("# Launch", "One plan.")))).toBe("[-Old words-]");
  });

  it("shows the first three new lines, and how many more there are", () => {
    const after = blocks("# Launch", "One plan.", "## Pricing", "Free for two people.", "- Pro\n- Team\n- Business", "Ask us.");
    expect(lines(changed(PAGE, blocks("# Launch", "One plan."), after))).toEqual(["+ # Pricing", "+ Free for two people.", "+ Pro", "3 more"]);
  });

  it("shows a few lines when several changed, each with what is new in it", () => {
    const before = blocks("# Launch", "The store opens on Friday.", "Riley writes the email.", "Same as ever.", "Sam reads it on Monday.");
    const after = blocks("# Launch", "The store opens on Sunday.", "Dana writes the email.", "Same as ever.", "Sam reads it on Tuesday.");
    expect(lines(changed(PAGE, before, after))).toEqual(["- The store opens on Friday.", "+ The store opens on Sunday.", "- Riley writes the email.", "+ Dana writes the email.", "1 more"]);
  });

  it("cuts a long paragraph to where it changed", () => {
    const filler = Array.from({ length: 120 }, (_, index) => `word${index}`).join(" ");
    const one = said(changed(PAGE, blocks(`${filler} Friday ${filler}`), blocks(`${filler} Monday ${filler}`)));
    expect(one).toMatch(/^… .*\[-Friday-]\{\+Monday\+}.* …$/);
    expect(one.length).toBeLessThan(220);
    const two = changed(PAGE, blocks(`${filler} Friday ${filler}`, `${filler} noon`), blocks(`${filler} Monday ${filler}`, `${filler} nine`));
    for (const line of lines(two)) expect(line).toMatch(/^[-+] … .*(Friday|Monday|noon|nine)/);
  });

  it("doesn't repeat the title of a new page", () => {
    expect(lines(made(PAGE, blocks("# Export your customers", "Open Customers and choose Export.", "## Notes", "They are in the file.", "Ask us.")))).toEqual([
      "+ Open Customers and choose Export.",
      "+ # Notes",
      "+ They are in the file.",
      "1 more",
    ]);
    expect(said(made(PAGE, "# Only a title\n"))).toBe("{+Only a title+}");
    expect(made(PAGE, "")).toBeNull();
  });

  it("says that a box was ticked, or a block moved", () => {
    expect(said(changed(PAGE, "- [ ] Call the printer\n- [ ] Pay Dana\n", "- [x] Call the printer\n- [ ] Pay Dana\n"))).toBe("Call the printer {+Checked+}");
    expect(said(changed(PAGE, "- [x] Call the printer\n- [x] Pay Dana\n", "- [ ] Call the printer\n- [ ] Pay Dana\n"))).toBe("Call the printer {+Not checked+} (1 more)");
    expect(said(changed(PAGE, blocks("One.", "Two.", "Three."), blocks("Two.", "Three.", "One.")))).toBe("One. {+Moved+}");
  });

  it("says what was moved to another section, not that the heading moved over it", () => {
    const page = (january: string, february: string) => blocks("# Roadmap", "## January", january, "## February", february);
    const invite = "- The new invite screen\\\n  Sam draws it";
    expect(said(changed(PAGE, page("- A faster list", `${invite}\n- Exports`), page(`- A faster list\n${invite}`, "- Exports")))).toBe("The new invite screen {+Moved to January+} (1 more)");
    expect(said(changed(PAGE, page("- One\n- Two\n- Three", "- Four"), page("- Two\n- Three", "- Four\n- One")))).toBe("One {+Moved to February+}");
    expect(said(changed(PAGE, page("- One\n- Two", "- Three"), page("- Two\n- One", "- Three")))).toMatch(/^(One|Two) \{\+Moved\+}$/);
    // A section that moved with what is in it, and one with nothing in it.
    expect(said(changed(PAGE, blocks("## January", "One.", "## February", "Two.", "Three."), blocks("## February", "Two.", "Three.", "## January", "One.")))).toBe("January {+Moved+} (1 more)");
    expect(said(changed(PAGE, blocks("## January", "One.", "## February"), blocks("## February", "## January", "One.")))).toBe("February {+Moved+}");
  });

  it("shows the text as it is written when the words are the same", () => {
    expect(lines(changed(PAGE, "[Prices](https://acme.example/a)\n", "[Prices](https://acme.example/b)\n"))).toEqual(["- [Prices](https://acme.example/a)", "+ [Prices](https://acme.example/b)"]);
    expect(said(changed(PAGE, "See our prices here\n", "See **our prices** here\n"))).toBe("See {+**+}our prices{+**+} here");
    expect(said(changed(PAGE, "---\ndescription: Old words\n---\n\nText.\n", "---\ndescription: New words\n---\n\nText.\n"))).toBe("description: [-Old-]{+New+} words");
    expect(lines(changed(PAGE, "Text.\n", "---\nstatus: Sent\nsent: 2026-12-25\n---\n\nText.\n"))).toEqual(["+ status: Sent", "+ sent: 2026-12-25"]);
    expect(said(changed(PAGE, "One.\n\nTwo.\n", "One.\n\n---\n\nTwo.\n"))).toBe("{+---+}");
    expect(lines(changed(PAGE, "```js\none();\n```\n", "```js\none();\ntwo();\nthree();\n```\n"))).toEqual(["+ two();", "+ three();"]);
  });

  it("shows the characters a reader sees, not how Markdown keeps them", () => {
    const list = (line: string) => `- ${line}\\\n  Sam asked for it.\n- Dates\n`;
    expect(said(changed(PAGE, list("Exports people can schedule"), list("Exports people can schedule **Move to January 18?**")))).toBe("Exports people can schedule{+ Move to January 18?+}");
    expect(said(changed(PAGE, "A line\\\nand 2\\*3 \\[draft\\]\n", "A line\\\nand 2\\*4 \\[draft\\]\n"))).toBe("and [-2*3-]{+2*4+} [draft]");
    expect(lines(made(PAGE, "One\\\nTwo  \nThree\nfour\n"))).toEqual(["+ One", "+ Two", "+ Three four"]);
    expect(said(changed(PAGE, "One.\n", "One.\n\n2026\\. \\*Not a list\\* &lt;b> &amp;copy; C:\\\\\n"))).toBe("{+2026. *Not a list* <b> &copy; C:\\+}");
    expect(said(changed(PAGE, "One.\n", "One.\n\nWrite `a\\*b` as \\`code\\`\n"))).toBe("{+Write a\\*b as `code`+}");
    expect(said(changed(PAGE, "- [ ] Pay \\[Dana\\]\n", "- [x] Pay \\[Dana\\]\n"))).toBe("Pay [Dana] {+Checked+}");
    expect(changed(PAGE, "One\\\nTwo\n", "One  \nTwo\n")).not.toBeNull();
  });

  it("has nothing to show for line ends, spaces and blank lines", () => {
    for (const after of ["# Launch\r\n\r\nOne plan.\r\n", "# Launch\n\nOne plan.", "# Launch\n\n\n\nOne plan.  \n", "\uFEFF# Launch\n\nOne plan.\n"]) {
      expect(changed(PAGE, "# Launch\n\nOne plan.\n", after), JSON.stringify(after)).toBeNull();
    }
  });

  it("shows a changed cell of a table with its row", () => {
    const table = (cost: string) => `| Plan | Cost |\n| --- | --- |\n| Pro | ${cost} |\n`;
    expect(said(changed(PAGE, table("$14"), table("$15")))).toBe("Pro · [-$14-]{+$15+}");
  });

  it("shows a skill's, a project's and a memory's file as a page", () => {
    for (const path of ["/Marketing/skills/launch-email/SKILL.md", "/Marketing/Spring launch/project.md", "/Marketing/MEMORY.md", "/Marketing/AGENTS.md"]) {
      expect(said(changed(path, "Write short.\n", "Write very short.\n")), path).toBe("Write {+very +}short.");
    }
  });
});

describe("a task", () => {
  const task = (fields: string, text = "Text.") => `---\nid: DEV-12\ntitle: Fix the login page\n${fields}\nrank: a0V\n---\n\n${text}\n`;

  it("says in words what changed about it", () => {
    expect(said(changed(TASK, task("status: in_review"), task("status: done")))).toBe("Moved to {+Done+}");
    expect(said(changed(TASK, task("status: todo\npriority: none"), task("status: todo\npriority: high")))).toBe("Priority {+High+}");
    expect(said(changed(TASK, task("priority: high"), task("priority: none")))).toBe("Priority [-High-]");
    expect(said(changed(TASK, task("due: 2027-03-03"), task("due: 2027-03-10")))).toMatch(/^Due \[-Mar 3(, 2027)?-]\{\+Mar 10(, 2027)?\+}$/);
    expect(said(changed(TASK, task("labels: [login, web]"), task("labels: [web, urgent fix]")))).toBe("Label [-login-]{+urgent fix+}");
    expect(said(changed(TASK, task("labels:\n  - login"), task("labels:\n  - login\n  - web\n  - app")))).toBe("Labels {+web+}{+app+}");
    expect(said(changed(TASK, task("status: todo").replace("login page", "sign-in page"), task("status: todo")))).toBe("Called Fix the [-sign-in-]{+login+} page");
  });

  it("names people and agents when it knows them", () => {
    const names = (ref: string) => (ref === "user:u1" ? "Sam Taylor" : ref === "agent:otterflo" ? "Otterflo" : null);
    expect(said(changed(TASK, task("assignee: user:u1"), task("assignee: agent:otterflo"), names))).toBe("Assigned to {+Otterflo+}");
    expect(said(changed(TASK, task("status: todo"), task("status: todo\nreviewer: user:u1"), names))).toBe("Reviewer {+Sam Taylor+}");
    expect(said(changed(TASK, task("assignee: user:u1"), task("assignee: user:u9"), names))).toBe("Assigned to {+someone else+}");
    expect(said(changed(TASK, task("assignee: user:u1"), task("status: done"), names))).toBe("Moved to {+Done+} · Assigned to {+nobody+}");
    // A task that says no status is in To do.
    expect(said(changed(TASK, task("assignee: user:u1"), task("status: todo"), names))).toBe("Assigned to {+nobody+}");
  });

  it("says a few of them in one line, and counts what is left", () => {
    expect(said(changed(TASK, task("status: todo\npriority: low", "Old."), task("status: done\npriority: high", "New.")))).toBe("Moved to {+Done+} · Priority [-Low-]{+High+} (1 more)");
  });

  it("shows its text like a page's", () => {
    expect(said(changed(TASK, task("status: todo", "Ask Sam first."), task("status: todo", "Ask Riley first.")))).toBe("Ask [-Sam-]{+Riley+} first.");
    expect(lines(made(TASK, task("status: todo", "Ask Sam first.\n\nThen fix it.")))).toEqual(["+ Ask Sam first.", "+ Then fix it."]);
  });

  it("has nothing to show for its place in the list", () => {
    expect(changed(TASK, task("status: todo"), task("status: todo").replace("a0V", "b1"))).toBeNull();
    expect(made(TASK, "---\nid: DEV-12\ntitle: Fix the login page\n---\n")).toBeNull();
  });
});

describe("a sheet", () => {
  const sheet = (...rows: string[][]) => `${rows.map((row) => row.join(",")).join("\n")}\n`;
  const BUGS = [["Bug", "From", "Status"], ["Dates show in UTC", "2 customers", "Open"], ["Search skips old notes", "1 customer", "Open"]];

  it("shows new rows under the header, the first three", () => {
    const more = [["Back button", "2 customers", "Open"], ["Phone numbers", "2 customers", "Open"], ["Slow list", "5 customers", "Open"], ["No icon", "1 customer", "Open"]];
    expect(changed(SHEET, sheet(...BUGS), sheet(...BUGS, ...more))).toEqual({
      kind: "rows",
      header: ["Bug", "From", "Status"],
      rows: more.slice(0, 3).map((cells) => ({ cells, mark: "added" })),
      more: 1,
    });
    expect(changed(SHEET, sheet(...BUGS), sheet(BUGS[0]!, BUGS[1]!))).toEqual({ kind: "rows", header: BUGS[0], rows: [{ cells: BUGS[2], mark: "removed" }] });
  });

  it("shows one changed cell with the name of its row", () => {
    const after = structuredClone(BUGS);
    after[1]![1] = "3 customers";
    expect(said(changed(SHEET, sheet(...BUGS), sheet(...after)))).toBe("Dates show in UTC [-2-]{+3+} customers");
    after[1] = ["Dates show in UTC", "2 customers", ""];
    expect(said(changed(SHEET, sheet(...BUGS), sheet(...after)))).toBe("Dates show in UTC [-Open-]");
    after[1] = ["Dates are wrong", "2 customers", "Open"];
    expect(said(changed(SHEET, sheet(...BUGS), sheet(...after)))).toBe("Dates [-show in UTC-]{+are wrong+}");
  });

  it("puts the columns that changed right after the name", () => {
    const after = structuredClone(BUGS);
    after[1]![2] = "Fixed";
    after[2]![2] = "Fixed";
    expect(changed(SHEET, sheet(...BUGS), sheet(...after))).toEqual({
      kind: "rows",
      header: ["Bug", "Status", "From"],
      rows: [
        { cells: ["Dates show in UTC", { before: "Open", after: "Fixed" }, "2 customers"] },
        { cells: ["Search skips old notes", { before: "Open", after: "Fixed" }, "1 customer"] },
      ],
    });
  });

  it("follows a new column in the middle, one that went and one with a new name", () => {
    const wide = BUGS.map(([bug, from, status], index) => [bug!, ["Team", "Web", "App"][index]!, from!, status!]);
    expect(changed(SHEET, sheet(...BUGS), sheet(...wide))).toEqual({
      kind: "rows",
      header: ["Bug", "Team", "From", "Status"],
      rows: [
        { cells: ["Dates show in UTC", { before: "", after: "Web" }, "2 customers", "Open"] },
        { cells: ["Search skips old notes", { before: "", after: "App" }, "1 customer", "Open"] },
      ],
    });
    expect(changed(SHEET, sheet(...wide), sheet(...BUGS))).toEqual({
      kind: "rows",
      header: ["Bug", "Team", "From", "Status"],
      rows: [
        { cells: ["Dates show in UTC", { before: "Web", after: "" }, "2 customers", "Open"] },
        { cells: ["Search skips old notes", { before: "App", after: "" }, "1 customer", "Open"] },
      ],
    });
    const renamed = structuredClone(BUGS);
    renamed[0]![1] = "Reported by";
    expect(said(changed(SHEET, sheet(...BUGS), sheet(...renamed)))).toBe("[-From-]{+Reported by+}");
  });

  it("knows a sheet that was only sorted, and one that is only written another way", () => {
    expect(said(changed(SHEET, sheet(...BUGS), sheet(BUGS[0]!, BUGS[2]!, BUGS[1]!)))).toBe("The same rows in a new order");
    expect(changed(SHEET, "Bug,From\nDates,\"2, or 3\"\n", "\"Bug\",\"From\"\r\n\"Dates\",\"2, or 3\"")).toBeNull();
  });

  it("shows the new rows of a sheet that has nothing in common with the old one", () => {
    const rows = { kind: "rows", header: ["Plan", "Cost", "Seats"], rows: [{ cells: ["Pro", "$14", "5"], mark: "added" }] };
    expect(changed(SHEET, sheet(...BUGS), "Plan,Cost,Seats\nPro,$14,5\n")).toEqual(rows);
    expect(changed(SHEET, "", "Plan,Cost,Seats\nPro,$14,5\n")).toEqual(rows);
    expect(changed(SHEET, sheet(...BUGS), "")).toEqual({ kind: "rows", rows: BUGS.map((cells) => ({ cells, mark: "removed" })) });
  });

  it("shows a new sheet's first rows, and reads tabs", () => {
    expect(made("/Development/bugs.tsv", BUGS.map((row) => row.join("\t")).join("\n"))).toEqual({
      kind: "rows",
      header: BUGS[0],
      rows: BUGS.slice(1).map((cells) => ({ cells, mark: "added" })),
    });
    expect(made(SHEET, "")).toBeNull();
    expect(made(SHEET, "Bug,From\n")).toEqual({ kind: "rows", rows: [{ cells: ["Bug", "From"], mark: "added" }] });
  });
});

describe("code and other text", () => {
  it("shows the lines that went and the lines that came", () => {
    const before = "export function total() {\n  const price = 10;\n  return price;\n}\n";
    expect(changed(CODE, before, before.replace("  return price;", "  const tax = 2;\n  return price + tax;"))).toEqual({
      kind: "lines",
      code: true,
      lines: [
        { text: "return price;", mark: "removed" },
        { text: "const tax = 2;", mark: "added" },
        { text: "return price + tax;", mark: "added" },
      ],
    });
  });

  it("keeps how the lines stand to each other, and shows five at most", () => {
    const body = ["    if (user) {", "      open();", "    }", "", "    if (guest) {", "      ask();", "    }", "    done();"];
    expect(lines(changed(CODE, "a();\n", `a();\n${body.join("\n")}\n`))).toEqual(["+ if (user) {", "+   open();", "+ }", "+ if (guest) {", "+   ask();", "2 more"]);
  });

  it("shows some of both when much went and much came", () => {
    const old = Array.from({ length: 10 }, (_, index) => `old${index}();`).join("\n");
    const now = Array.from({ length: 10 }, (_, index) => `now${index}();`).join("\n");
    expect(lines(changed(CODE, `${old}\n`, `${now}\n`))).toEqual(["- old0();", "- old1();", "+ now0();", "+ now1();", "+ now2();", "15 more"]);
  });

  it("starts a long line where it changed", () => {
    const start = `const message = "${"a long text ".repeat(20)}`;
    const [was, is] = lines(changed(CODE, `${start}old";\n`, `${start}new";\n`));
    expect(was).toMatch(/^- ….*old";$/);
    expect(is).toMatch(/^\+ ….*new";$/);
    expect(was!.length).toBeLessThan(120);
  });

  it("has nothing to show for line ends and spaces at the end of a line", () => {
    expect(changed(CODE, "a();\nb();\n", "a();\r\nb();  \r\n")).toBeNull();
  });

  it("uses the reading font for plain text", () => {
    expect(changed("/Marketing/notes.txt", "one\n", "one\ntwo\n")).toEqual({ kind: "lines", lines: [{ text: "two", mark: "added" }] });
  });
});

describe("names, files, routines and what has no picture", () => {
  const moved = (before: Pictured["before"], path: string) => pictureOf(file(path, { kind: "moved", from: null, to: null, before }), { before: null, after: null });

  it("shows the old name and the new one", () => {
    expect(said(moved({ parentId: "f1", name: "Launch plan.md", path: "/Marketing/Launch plan.md" }, "/Marketing/Launch plan, March.md"))).toBe("[-Launch plan.md-]{+Launch plan, March.md+}");
    expect(said(moved({ parentId: "f1", name: "Launch plan.md" }, "/Marketing/Launch.md"))).toBe("[-Launch plan.md-]{+Launch.md+}");
  });

  it("shows the old folder and the new one when only the folder is another", () => {
    expect(said(moved({ parentId: "f1", name: "Prices.md", path: "/Marketing/Drafts/Prices.md" }, "/Sales/Prices.md"))).toBe("[-Marketing / Drafts-]{+Sales+}");
    expect(said(moved({ parentId: "f1", name: "Prices.md", path: "/Marketing/Prices.md" }, "/Sales/Price list.md"))).toBe("[-Marketing / Prices.md-]{+Sales / Price list.md+}");
    expect(moved({ parentId: "f1", name: "Prices.md" }, "/Sales/Prices.md")).toBeNull();
    expect(moved(undefined, "/Sales/Prices.md")).toBeNull();
  });

  it("has no picture for what was deleted, and for files nobody reads as text", () => {
    expect(pictureOf(file(PAGE, { kind: "deleted", from: null, to: null }), { before: null, after: null })).toBeNull();
    for (const path of ["/Sales/budget.xlsx", "/Legal/terms.pdf", "/Legal/terms.docx", "/Marketing/kit.zip"]) expect(changed(path, "a", "b"), path).toBeNull();
    expect(pictureOf(file(PAGE), { before: null, after: "Text\n" }), "the old text couldn't be read").toBeNull();
  });

  it("lists a repo's or a run's files with their lines, up to four", () => {
    const files = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"].map((name, index) => ({ name, added: index + 1, removed: 0 }));
    expect(filesPicture(files)).toEqual({ kind: "files", names: files.slice(0, 4), more: 2 });
    expect(filesPicture(["one.md", "two.md"])).toEqual({ kind: "files", names: ["one.md", "two.md"] });
    expect(filesPicture([])).toBeNull();
  });

  it("shows the changed line of a routine", () => {
    const before = { instruction: "Start with the bug.\nThen say who reported it." };
    const after = { instruction: "Start with the customer.\nThen say who reported it." };
    expect(said(routinePicture({ before, after }))).toBe("Start with the [-bug-]{+customer+}.");
    expect(said(routinePicture({ before: { name: "Bug digest" }, after: { name: "Weekly bug digest" } }))).toBe("[-Bug-]{+Weekly bug+} digest");
    expect(said(routinePicture({ before: { description: "" }, after: { description: "Every Monday" } }))).toBe("{+Every Monday+}");
    expect(routinePicture({ before: { mode: "auto" }, after: { mode: "ask" } })).toBeNull();
    expect(routinePicture({ before: null, after: null })).toBeNull();
  });
});

describe("a big file", () => {
  it("doesn't make anyone wait", () => {
    const text = (word: string) => Array.from({ length: 6000 }, (_, index) => `${word} says something about line ${index} of a long page, ${word}.`).join("\n\n");
    const rows = (mark: string) => `Name,City,Orders,Note\n${Array.from({ length: 20_000 }, (_, index) => `Customer ${index},City ${index % 90},${index % 7 === 0 ? mark : index},${index % 3}`).join("\n")}\n`;
    const start = performance.now();
    const page = changed(PAGE, text("Alex"), text("Riley"));
    const paged = performance.now();
    const sheet = changed(SHEET, rows("old"), rows("new"));
    const done = performance.now();
    expect(lines(page).length).toBe(5);
    expect(sheet).toMatchObject({ kind: "rows", more: 2855 });
    // Far less on a quiet computer: this one may be building ten things at once.
    expect(paged - start, "a page").toBeLessThan(4000);
    expect(done - paged, "a sheet").toBeLessThan(4000);
  });
});

describe("the same in a few words", () => {
  const words = (path: string, before: string | null, after: string, kind: Change["kind"] = "changed") => wordsOfChange(file(path, { kind }), { before, after });

  it("says how many rows came or went, else how many changes there are and where", () => {
    expect(words(SHEET, "Bug,From\na,1\n", "Bug,From\na,1\nb,2\nc,3\n")).toBe("2 rows added");
    expect(words(SHEET, "Bug,From\na,1\n", `Bug,From\na,1\n${Array.from({ length: 1200 }, (_, index) => `n${index},${index}\n`).join("")}`)).toBe("1,200 rows added");
    expect(words(SHEET, "Bug,From\na,1\nb,2\n", "Bug,From\na,1\n")).toBe("1 row removed");
    expect(words(SHEET, "Bug,From\na,1\nb,2\n", "Bug,From\na,5\nb,2\n")).toBe("1 change · From");
    expect(words(SHEET, "Bug,From\na,1\nb,2\n", "Bug,Team,From\na,Web,1\nb,App,2\n")).toBe("New column · Team");
    expect(words(SHEET, "Bug,Team,From\na,Web,1\nb,App,2\n", "Bug,From\na,1\nb,2\n")).toBe("Column removed · Team");
    expect(words(SHEET, "Bug,From\na,1\nb,2\n", "Bug,From\nb,2\na,1\n")).toBe("Rows in a new order");
    expect(words(PAGE, "# Launch\n\n## Pricing\n\nOne plan.\n", "# Launch\n\n## Pricing\n\nTwo plans.\n")).toBe("1 change · Pricing");
    expect(words(CODE, "a();\nb();\n", "a();\nc();\n")).toBe("1 change · Line 2");
  });

  it("gives the number alone, the same as its words", () => {
    const count = (before: string, after: string) => sheetCount(...([before, after].map((text) => text.trim().split("\n").map((row) => row.split(","))) as [string[][], string[][]]));
    expect(count("Bug,From\na,1\n", "Bug,From\na,1\nb,2\nc,3\n"), "2 rows added").toBe(2);
    expect(count("Bug,From\na,1\nb,2\n", "Bug,From\na,1\n"), "1 row removed").toBe(1);
    expect(count("Bug,From\na,1\nb,2\n", "Bug,From\na,5\nb,2\n")).toBe(1);
    expect(count("Bug,From\na,1\nb,2\n", "Bug,Team,From\na,Web,1\nb,App,2\n"), "one new column, whatever is in it").toBe(1);
    expect(count("Bug,From\na,1\nb,2\n", "Bug,From\nb,2\na,1\n"), "a new order").toBe(1);
    expect(count("Bug,From\na,1\n", "Bug,From\na,1\n")).toBe(0);
    expect(count("Bug,From\na,1\nb,2\n", "City,Orders\nAustin,9\nBoston,4\n"), "nothing in common").toBeNull();
    // The words and the number never say two things.
    expect(words(SHEET, "Bug,From,To\na,1,x\nb,2,y\n", "Bug,From,To\na,5,z\nb,2,y\nc,3,w\n")).toContain("3 changes");
    expect(count("Bug,From,To\na,1,x\nb,2,y\n", "Bug,From,To\na,5,z\nb,2,y\nc,3,w\n")).toBe(3);
  });

  it("has a word for a new file, and none when nothing can be read", () => {
    expect(words(SHEET, null, "Bug,From\na,1\n", "made")).toBe("New sheet");
    expect(words(PAGE, null, "# Launch\n", "made")).toBe("New page");
    expect(words(TASK, null, "---\nid: DEV-12\n---\n", "made")).toBe("New task");
    expect(words("/Sales/budget.xlsx", null, "", "made")).toBe("New sheet");
    expect(words("/Legal/terms.pdf", null, "", "made")).toBe("New file");
    for (const path of ["/Sales/budget.xlsx", "/Legal/terms.pdf", "/Marketing/hero.png"]) expect(words(path, null, ""), path).toBe("New version");
    expect(wordsOfChange(file(PAGE), { before: null, after: null })).toBeNull();
  });
});
