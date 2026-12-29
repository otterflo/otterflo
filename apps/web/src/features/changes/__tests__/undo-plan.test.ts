import { describe, expect, it } from "vitest";
import { stretchesOf, undoPlan, wantedTexts, type Change, type FileNow, type FileVersion } from "../undo-plan";

/*
 * What Undo does with one change, as a plan: put the version before it back, take only the change
 * out of what stands there now, delete, bring back, move back, or say why not. Everything someone
 * wrote after the change has to be there afterwards, byte for byte.
 */

const alex: FileVersion["createdBy"] = { userId: "u_alex", name: "Alex Morgan", agent: null, device: null, runId: null };
const sam: FileVersion["createdBy"] = { userId: "u_sam", name: "Sam Taylor", agent: null, device: null, runId: null };
const agent: FileVersion["createdBy"] = { userId: "u_alex", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" }, device: null, runId: "run-1" };

const hash = (text: string) => `hash:${text}`;

interface Saved {
  by: FileVersion["createdBy"];
  text: string;
}

const at = (path: string): FileNow["place"] => ({ parentId: "folder", name: path.slice(path.lastIndexOf("/") + 1), path });

/** A file as it is now, from everything that was saved in it, oldest first. */
function fileNow(saves: Saved[], more: Partial<FileNow> = {}): FileNow {
  const versions = saves.map(({ by, text }, index) => ({ version: index + 1, contentHash: hash(text), createdBy: by })).reverse();
  return {
    place: at("/Marketing/launch.md"),
    versions,
    texts: new Map(saves.map(({ text }, index) => [index + 1, text])),
    bringsBack: true,
    ...more,
  };
}

const changed = (path: string, from: number, to: number): Change => ({ nodeId: "n1", path, kind: "changed", from, to });

/** The agent changed `before` into `after`, then Sam saved `now`: the plan for the agent's change. */
const plan = (path: string, before: string, after: string, now: string) =>
  undoPlan(changed(path, 1, 2), fileNow([{ by: alex, text: before }, { by: agent, text: after }, { by: sam, text: now }], { place: at(path) }));

/** The text left once only the agent's change is out. */
function without(path: string, before: string, after: string, now: string): string {
  const done = plan(path, before, after, now);
  if (done.kind !== "merge") throw new Error(`Expected a merge, got "${done.kind}"`);
  return done.text;
}

const PAGE = "/Marketing/launch.md";
const TASK = "/Development/tasks/DEV-12 Fix the login page.md";
const CODE = "/Development/src/login.ts";
const TEXT = "/Marketing/notes.txt";
const SHEET = "/Sales/pipeline.csv";
const JSON_FILE = "/Design/tokens.json";
const ARTBOARD = "/Marketing/Launch posts/artboards/Hero.html";

const page = (...blocks: string[]) => `${blocks.join("\n\n")}\n`;

describe("nothing changed since", () => {
  it("puts the version before it back, whatever kind of file it is", () => {
    for (const path of [PAGE, TASK, CODE, SHEET, ARTBOARD, "/Sales/budget.xlsx", "/Marketing/hero.png", "/Legal/terms.pdf"]) {
      const now = fileNow([{ by: alex, text: "one\n" }, { by: agent, text: "two\n" }], { texts: new Map(), place: at(path) });
      expect(undoPlan(changed(path, 1, 2), now)).toEqual({ kind: "put back", version: 1 });
    }
  });

  it("puts it back too when someone changed something and then took it back", () => {
    const now = fileNow([{ by: alex, text: "one" }, { by: agent, text: "two" }, { by: sam, text: "three" }, { by: sam, text: "two" }], { place: at("/Sales/budget.xlsx") });
    expect(undoPlan(changed("/Sales/budget.xlsx", 1, 2), now)).toEqual({ kind: "put back", version: 1 });
  });

  it("asks for no texts when none are needed", () => {
    expect(wantedTexts(changed(PAGE, 1, 2), fileNow([{ by: alex, text: "one" }, { by: agent, text: "two" }]))).toEqual([]);
    // Later changes: before, after and now.
    const later = fileNow([{ by: alex, text: "one" }, { by: agent, text: "two" }, { by: sam, text: "three" }]);
    expect([...wantedTexts(changed(PAGE, 1, 2), later)].sort()).toEqual([1, 2, 3]);
    expect(wantedTexts(changed("/Sales/budget.xlsx", 1, 2), { ...later, place: at("/Sales/budget.xlsx") })).toEqual([]);
  });

  it("asks for a task's texts always: its status may go back", () => {
    expect([...wantedTexts(changed(TASK, 1, 2), fileNow([{ by: alex, text: "one" }, { by: agent, text: "two" }], { place: at(TASK) }))].sort()).toEqual([1, 2]);
  });
});

describe("a page someone changed since", () => {
  const before = page("# Spring launch", "We open in March.", "## Goals", "10,000 sign-ups.", "## Timeline", "Alex writes the brief.");
  const after = page("# Spring launch", "We open in April.", "## Goals", "10,000 sign-ups.", "## Timeline", "Alex writes the brief.");

  it("takes only the change out and keeps every other block exactly as it is", () => {
    const now = page("# Spring launch", "We open in April.", "## Goals", "12,000 sign-ups, says Sam.", "## Timeline", "Alex writes the brief.", "Sam checks it.");
    expect(without(PAGE, before, after, now)).toBe(
      page("# Spring launch", "We open in March.", "## Goals", "12,000 sign-ups, says Sam.", "## Timeline", "Alex writes the brief.", "Sam checks it."),
    );
  });

  it("doesn't guess when the same paragraph was changed again", () => {
    expect(plan(PAGE, before, after, after.replace("We open in April.", "We open in April, on the 14th.")).kind).toBe("overlap");
    // Another sentence of it is the same paragraph.
    expect(plan(PAGE, before, after, after.replace("We open in April.", "We open in April. Doors at nine.")).kind).toBe("overlap");
    // Taken out since: nobody can say where the old words would go.
    expect(plan(PAGE, before, after, after.replace("We open in April.\n\n", "")).kind).toBe("overlap");
  });

  it("lets the next paragraph and the heading above change", () => {
    expect(without(PAGE, before, after, after.replace("## Goals", "## What we want"))).toBe(before.replace("## Goals", "## What we want"));
    expect(without(PAGE, before, after, after.replace("# Spring launch", "# The spring launch"))).toBe(before.replace("# Spring launch", "# The spring launch"));
  });

  it("keeps a paragraph someone added in the middle of what the agent wrote, or says it can't", () => {
    const written = page("# Spring launch", "We open in March.", "The agent's first.", "The agent's second.", "## Goals");
    const old = page("# Spring launch", "We open in March.", "## Goals");
    const now = written.replace("The agent's second.", "Sam's own.\n\nThe agent's second.");
    const done = plan(PAGE, old, written, now);
    if (done.kind === "merge") {
      expect(done.text).toContain("Sam's own.");
      expect(done.text).not.toContain("The agent's");
    } else expect(done.kind).toBe("overlap");
    // Right after it: it stays, the agent's goes.
    expect(without(PAGE, old, written, written.replace("## Goals", "Sam's own.\n\n## Goals"))).toBe(old.replace("## Goals", "Sam's own.\n\n## Goals"));
  });

  it("brings a deleted paragraph back to where it stood", () => {
    const gone = before.replace("10,000 sign-ups.\n\n", "");
    const now = gone.replace("Alex writes the brief.", "Alex writes the brief by Friday.");
    expect(without(PAGE, before, gone, now)).toBe(before.replace("Alex writes the brief.", "Alex writes the brief by Friday."));
  });

  it("never lets a block stand on the page twice", () => {
    const gone = before.replace("10,000 sign-ups.\n\n", "");
    // Sam missed it and wrote it down again, at the end.
    expect(plan(PAGE, before, gone, `${gone}\n10,000 sign-ups.\n`).kind).toBe("overlap");
    // Two that were the same before the change are fine.
    const twice = page("# Notes", "Call Dana.", "## Later", "Call Dana.", "The end.");
    const once = page("# Notes", "## Later", "Call Dana.", "The end.");
    expect(without(PAGE, twice, once, once.replace("The end.", "The very end."))).toBe(twice.replace("The end.", "The very end."));
  });

  it("follows a block that was moved, or says it can't", () => {
    // The agent moved the timeline up; Sam changed something else.
    const moved = page("# Spring launch", "## Timeline", "Alex writes the brief.", "We open in March.", "## Goals", "10,000 sign-ups.");
    expect(without(PAGE, before, moved, moved.replace("10,000", "12,000"))).toBe(before.replace("10,000", "12,000"));
    // Sam changed a word in what the agent had moved.
    const both = plan(PAGE, before, moved, moved.replace("We open in March.", "We open in March, says Sam."));
    if (both.kind === "merge") expect(both.text.match(/We open in March/g)).toHaveLength(1);
    // Sam moved what the agent had changed.
    const away = page("# Spring launch", "## Goals", "10,000 sign-ups.", "## Timeline", "Alex writes the brief.", "We open in April.");
    const later = plan(PAGE, before, after, away);
    if (later.kind === "merge") {
      expect(later.text).toContain("We open in March.");
      expect(later.text).not.toContain("We open in April.");
    } else expect(later.kind).toBe("overlap");
  });

  it("says when the change is already gone, and only then", () => {
    expect(plan(PAGE, before, after, before).kind).toBe("already gone");
    // Sam took it back by hand and went on writing.
    expect(plan(PAGE, before, after, `${before}\nSam went on.\n`).kind).toBe("already gone");
    // Half of it is still there.
    const two = after.replace("Alex writes the brief.", "Otterflo writes the brief.");
    const half = `${before.replace("Alex writes the brief.", "Otterflo writes the brief.")}\nSam went on.\n`;
    expect(without(PAGE, before, two, half)).toBe(`${before}\nSam went on.\n`);
  });

  it("takes back an edit that is only blank lines, and says it is gone only when it is", () => {
    const wide = before.replace("We open in March.\n\n", "We open in March.\n\n\n\n");
    expect(without(PAGE, before, wide, wide.replace("10,000", "12,000"))).toBe(before.replace("10,000", "12,000"));
  });

  it("keeps items of one list apart: a ticked box and a new line don't get in each other's way", () => {
    const list = page("# Today", "- [ ] Write the brief\n- [ ] Book the room\n- [ ] Call Dana", "That is all.");
    const added = list.replace("- [ ] Call Dana", "- [ ] Call Dana\n- [ ] Send the invoice");
    const ticked = added.replace("- [ ] Book the room", "- [x] Book the room");
    expect(without(PAGE, list, added, ticked)).toBe(list.replace("- [ ] Book the room", "- [x] Book the room"));
    // The same box, twice.
    const agentTicked = list.replace("- [ ] Call Dana", "- [x] Call Dana");
    expect(plan(PAGE, list, agentTicked, agentTicked.replace("- [x] Call Dana", "- [x] Call Dana at two")).kind).toBe("overlap");
  });

  it("doesn't bring a line back that someone deleted after the change had moved it under another item", () => {
    const list = page("# Today", "- [ ] Write the brief\n  - Sam\n  - Dana\n- [ ] Book the room\n- [ ] Call Riley");
    const moved = page("# Today", "- [ ] Write the brief\n- [ ] Book the room\n  - Sam\n- [ ] Call Riley");
    expect(plan(PAGE, list, moved, moved.replace("  - Sam\n", "")).kind).toBe("overlap");
    expect(without(PAGE, list, moved, moved.replace("Call Riley", "Call Casey"))).toBe(list.replace("Call Riley", "Call Casey"));
  });

  it("does the same for a table's rows", () => {
    const table = page("# Prices", "| Plan | Price |\n| --- | --- |\n| Free | 0 |\n| Team | 32 |", "Per person.");
    const raised = table.replace("| Team | 32 |", "| Team | 36 |");
    const now = raised.replace("| Free | 0 |", "| Free | nothing |");
    expect(without(PAGE, table, raised, now)).toBe(table.replace("| Free | 0 |", "| Free | nothing |"));
  });

  it("keeps odd Markdown byte for byte", () => {
    const odd = "Intro with __bold__ and *it*.\n\n\n\n*   loose item\n*   another\n\n```js\nconst a = 1;\n\n\nrun();\n```\n\n> quoted\n> twice\n\nTail.   \n";
    const next = odd.replace("Intro with", "An intro with");
    expect(without(PAGE, odd, next, next.replace("Tail.   ", "Tail, longer.   "))).toBe(odd.replace("Tail.   ", "Tail, longer.   "));
  });

  it("keeps Windows line ends, and gives them to the words that come back", () => {
    const windows = (text: string) => text.replace(/\n/g, "\r\n");
    const now = windows(after.replace("10,000 sign-ups.", "12,000 sign-ups."));
    expect(without(PAGE, windows(before), windows(after), now)).toBe(windows(before.replace("10,000 sign-ups.", "12,000 sign-ups.")));
    // The agent wrote the file again with other line ends: they go back as well, everywhere.
    expect(without(PAGE, windows(before), after, after.replace("10,000 sign-ups.", "12,000 sign-ups."))).toBe(windows(before.replace("10,000 sign-ups.", "12,000 sign-ups.")));
    // Sam's editor changed them later: the file keeps Sam's.
    expect(without(PAGE, before, after, now)).toBe(windows(before.replace("10,000 sign-ups.", "12,000 sign-ups.")));
  });

  it("takes line ends back when they were the whole change", () => {
    const windows = before.replace(/\n/g, "\r\n");
    expect(without(PAGE, windows, before, before.replace("10,000", "12,000"))).toBe(windows.replace("10,000", "12,000"));
  });

  it("works in a page without a last line end, and with blank lines at the end", () => {
    const bare = before.trimEnd();
    expect(without(PAGE, bare, `${bare}\n\nThe agent's.`, `${bare}\n\nThe agent's.\n\nSam's.`)).toBe(`${bare}\n\nSam's.`);
    const open = `${before}\n\n\n`;
    const next = open.replace("March", "April");
    expect(without(PAGE, open, next, next.replace("10,000", "12,000"))).toBe(open.replace("10,000", "12,000"));
  });

  it("reads a very long page line by line, so that it doesn't stop the app", () => {
    const long = page("---\ntitle: Log\n---", ...Array.from({ length: 20_000 }, (_, day) => `Day ${day}: nothing new, word ${day * 31}.`));
    const written = long.replace("Day 9000: nothing new", "Day 9000: the agent wrote");
    const now = written.replace("Day 9001: nothing new", "Day 9001: Sam wrote").replace("title: Log", "title: Our log");
    expect(without(PAGE, long, written, now)).toBe(long.replace("Day 9001: nothing new", "Day 9001: Sam wrote").replace("title: Log", "title: Our log"));
    expect(plan(PAGE, long, written, written.replace("the agent wrote", "Sam wrote over it")).kind).toBe("overlap");
  });

  it("doesn't compare everything with everything in a long file: it says it can't", () => {
    const lines = (word: string) => Array.from({ length: 6000 }, (_, at) => `A ${word} ${at} in a line of its own, number ${at}.`);
    const long = page("Before.", ...lines("first"), "After.");
    const cut = page("Before.", "After.");
    expect(plan(PAGE, long, cut, page("Before.", "After.", ...lines("second"))).kind).toBe("overlap");
  });

  it("leaves a page empty when only the change was in it", () => {
    const now = fileNow([{ by: alex, text: "" }, { by: agent, text: "Hello.\n" }]);
    expect(undoPlan(changed(PAGE, 1, 2), now)).toEqual({ kind: "put back", version: 1 });
    expect(without(PAGE, "", "Hello.\n", "Hello.\n\nSam's.\n")).toBe("Sam's.\n");
  });
});

describe("the lines on top of a page", () => {
  const before = "---\ntitle: Launch\nstatus: draft\nowner: Sam\n---\n\nWe open in March.\n\nSam checks it.\n";

  it("are taken back line by line, so a status set later stays", () => {
    const after = before.replace("title: Launch", "title: Spring launch").replace("March", "April");
    const now = after.replace("status: draft", "status: final").replace("Sam checks it.", "Sam checked it.");
    expect(without(PAGE, before, after, now)).toBe(before.replace("status: draft", "status: final").replace("Sam checks it.", "Sam checked it."));
  });

  it("don't guess when the same line was set again", () => {
    const after = before.replace("status: draft", "status: review");
    expect(plan(PAGE, before, after, after.replace("status: review", "status: final")).kind).toBe("overlap");
  });

  it("never hold the same thing twice", () => {
    const after = before.replace("owner: Sam\n", "");
    const now = after.replace("title: Launch\n", "owner: Dana\ntitle: Launch\n");
    expect(plan(PAGE, before, after, now).kind).toBe("overlap");
  });

  it("come and go as a whole", () => {
    const bare = "We open in March.\n\nSam checks it.\n";
    const topped = `---\ntitle: Launch\n---\n\n${bare}`;
    expect(without(PAGE, bare, topped, topped.replace("March", "April"))).toBe(bare.replace("March", "April"));
    expect(without(PAGE, topped, bare, bare.replace("March", "April"))).toBe(topped.replace("March", "April"));
  });
});

describe("a task's file", () => {
  const before = "---\nid: DEV-12\ntitle: Fix the login page\nstatus: todo\npriority: high\n---\n\nThe button jumps.\n\n- [ ] Find out why\n- [ ] Fix it\n\n\n";

  it("is taken back line by line, blank lines at the end and all", () => {
    const after = before.replace("status: todo", "status: in_review").replace("- [ ] Find out why", "- [x] Find out why");
    const now = after.replace("priority: high", "priority: low").replace("- [ ] Fix it", "- [ ] Fix it\n- [ ] Tell Dana");
    expect(plan(TASK, before, after, now)).toEqual({
      kind: "merge",
      text: before.replace("priority: high", "priority: low").replace("- [ ] Fix it", "- [ ] Fix it\n- [ ] Tell Dana"),
      status: { from: "in_review", to: "todo" },
    });
  });

  it("refuses when someone set the status later", () => {
    const after = before.replace("status: todo", "status: in_review");
    expect(plan(TASK, before, after, after.replace("status: in_review", "status: done")).kind).toBe("overlap");
  });

  it("says which status it goes back to, and nothing when it stays", () => {
    const moved = fileNow([{ by: alex, text: before }, { by: agent, text: before.replace("status: todo", "status: done") }], { place: at(TASK) });
    expect(undoPlan(changed(TASK, 1, 2), moved)).toEqual({ kind: "put back", version: 1, status: { from: "done", to: "todo" } });
    const same = fileNow([{ by: alex, text: before }, { by: agent, text: before.replace("jumps", "shakes") }], { place: at(TASK) });
    expect(undoPlan(changed(TASK, 1, 2), same)).toEqual({ kind: "put back", version: 1 });
  });

  it("keeps a paragraph someone deleted since deleted", () => {
    const after = before.replace("- [ ] Find out why\n", "");
    const now = after.replace("The button jumps.\n\n", "");
    expect(without(TASK, before, after, now)).toBe(before.replace("The button jumps.\n\n", ""));
  });
});

describe("text and code", () => {
  const before = "export function login() {\n  return null;\n}\n\nexport function logout() {\n  return null;\n}\n";

  it("goes line by line", () => {
    const after = before.replace("export function login() {\n  return null;", "export async function login() {\n  await check();\n  return user;");
    const now = after.replace("logout() {\n  return null;", "logout() {\n  forget();\n  return null;");
    expect(without(CODE, before, after, now)).toBe(before.replace("logout() {\n  return null;", "logout() {\n  forget();\n  return null;"));
  });

  it("refuses when the same line changed again, or something was written into the change", () => {
    const after = before.replace("  return null;\n}\n\nexport function logout", "  check();\n  return user;\n}\n\nexport function logout");
    expect(plan(CODE, before, after, after.replace("return user;", "return user!;")).kind).toBe("overlap");
    expect(plan(CODE, before, after, after.replace("  check();\n", "  check();\n  log();\n")).kind).toBe("overlap");
  });

  it("brings a function back although others end the same way", () => {
    const after = before.replace("export function login() {\n  return null;\n}\n\n", "");
    const now = `${after}\nexport function reset() {\n  return null;\n}\n`;
    expect(without(CODE, before, after, now)).toBe(`${before}\nexport function reset() {\n  return null;\n}\n`);
  });

  it("refuses when what comes back was written somewhere else since", () => {
    const imports = `import { check } from "./check";\n\n${before}`;
    const now = before.replace("export function logout", 'import { check } from "./check";\n\nexport function logout');
    expect(plan(CODE, imports, before, now).kind).toBe("overlap");
  });

  it("works without a last line end", () => {
    expect(without(TEXT, "one\ntwo", "one\ntwo\nthree", "one\ntwo\nthree\nfour")).toBe("one\ntwo\nfour");
    expect(without(TEXT, "one\ntwo", "ONE\ntwo\n", "ONE\ntwo\nthree\n")).toBe("one\ntwo\nthree");
    expect(without(TEXT, "one\ntwo\n", "one\ntwo\nthree", "zero\none\ntwo\nthree")).toBe("zero\none\ntwo\n");
  });

  it("puts lines nobody can place in the wrong order never", () => {
    // Both wrote at the same place: which one comes first is a guess.
    expect(plan(TEXT, "one\ntwo\nthree\n", "one\nthree\n", "one\nsomething else\nthree\n").kind).toBe("overlap");
  });
});

describe("JSON", () => {
  const before = '{\n  "name": "Acme",\n  "color": "navy",\n  "size": 12\n}\n';

  it("is taken back line by line while it still reads as JSON", () => {
    const after = before.replace('"navy"', '"apricot"');
    expect(without(JSON_FILE, before, after, after.replace("12", "14"))).toBe(before.replace("12", "14"));
  });

  it("sets the commas a line needs where it stands now", () => {
    const list = '[\n  { "name": "navy" },\n  { "name": "sand" }\n]\n';
    const after = '[\n  { "name": "sand" }\n]\n';
    // Sam took the last one out, or added one after it.
    expect(without(JSON_FILE, list, after, "[\n]\n")).toBe('[\n  { "name": "navy" }\n]\n');
    expect(without(JSON_FILE, after, list, list.replace('"sand" }', '"sand" },\n  { "name": "kelp" }'))).toBe('[\n  { "name": "sand" },\n  { "name": "kelp" }\n]\n');
    // The last one, which gave the line above it a comma.
    const added = before.replace('"size": 12', '"size": 12,\n  "font": "Inter"');
    expect(without(JSON_FILE, before, added, added.replace('"Inter"', '"Inter",\n  "round": true'))).toBe(before.replace('"size": 12', '"size": 12,\n  "round": true'));
  });

  it("refuses when it wouldn't read as JSON any more", () => {
    // Sam broke it: nothing goes into a broken file.
    const broken = before.replace("navy", "apricot").replace('"size": 12', '"size": ');
    expect(plan(JSON_FILE, before, before.replace("navy", "apricot"), broken).kind).toBe("overlap");
  });

  it("refuses when a name would be in it twice", () => {
    const after = before.replace('  "color": "navy",\n', "");
    const now = after.replace('  "name": "Acme",', '  "color": "sand",\n  "name": "Acme",');
    expect(plan(JSON_FILE, before, after, now).kind).toBe("overlap");
  });

  it("leaves files alone that were never strict JSON, but still goes by their lines", () => {
    const loose = '{\n  // the name\n  "name": "Acme",\n  "size": 12,\n}\n';
    const after = loose.replace("12", "13");
    expect(without("/Development/tsconfig.json", loose, after, after.replace("the name", "our name"))).toBe(loose.replace("the name", "our name"));
  });
});

describe("an artboard", () => {
  const before = [
    '<div data-artboard data-oid="herosq01" data-name="Hero" data-preset="square" data-x="0" data-y="0" style="width: 400px; height: 400px">',
    '  <h1 data-oid="title1" style="color: navy">Open in March</h1>',
    '  <div data-oid="group1">',
    '    <p data-oid="doors1">Doors at nine.</p>',
    "  </div>",
    '  <img data-oid="photo1" src="../assets/raft.png">',
    "</div>",
    "",
  ].join("\n");

  it("goes back layer by layer", () => {
    const after = before.replace("Open in March", "Open in April");
    const now = after.replace("Doors at nine.", "Doors at ten.");
    expect(without(ARTBOARD, before, after, now)).toBe(before.replace("Doors at nine.", "Doors at ten."));
  });

  it("refuses when the same layer changed again", () => {
    const after = before.replace("Open in March", "Open in April");
    expect(plan(ARTBOARD, before, after, after.replace('data-oid="title1" style="color: navy"', 'data-oid="title1" style="color: red"')).kind).toBe("overlap");
  });

  it("never lets a layer stand in it twice", () => {
    const after = before.replace('  <h1 data-oid="title1" style="color: navy">Open in March</h1>\n', "");
    // Sam put the layer back somewhere else, a little different.
    const now = after.replace('  <img data-oid="photo1"', '  <h1 data-oid="title1" style="color: navy">Open in May</h1>\n  <img data-oid="photo1"');
    expect(plan(ARTBOARD, before, after, now).kind).toBe("overlap");
  });

  it("brings a layer back with everything in it", () => {
    const after = before.replace('  <div data-oid="group1">\n    <p data-oid="doors1">Doors at nine.</p>\n  </div>\n', "");
    const now = after.replace("Open in March", "Open in May");
    expect(without(ARTBOARD, before, after, now)).toBe(before.replace("Open in March", "Open in May"));
  });

  it("refuses when someone put a layer into one that would go", () => {
    const bare = before.replace('  <div data-oid="group1">\n    <p data-oid="doors1">Doors at nine.</p>\n  </div>\n', "");
    const now = before.replace('    <p data-oid="doors1">Doors at nine.</p>', '    <p data-oid="doors1">Doors at nine.</p>\n    <p data-oid="friend">Bring a friend.</p>');
    expect(plan(ARTBOARD, bare, before, now).kind).toBe("overlap");
  });

  it("never lets a layer slip into another one because the end of a layer looks like any other", () => {
    const box = (id: string, ...inside: string[]) => [`  <div data-oid="${id}">`, ...inside.map((line) => `    ${line}`), "  </div>"].join("\n");
    const board = (...boxes: string[]) => ['<div data-artboard data-oid="herosq01" data-name="Hero" data-preset="square" data-x="0" data-y="0" style="width: 400px">', ...boxes, "</div>", ""].join("\n");
    const [one, two, three] = ["one", "two", "three"].map((id) => `<p data-oid="${id}xxx">Say ${id}</p>`) as [string, string, string];
    const after = board(box("first1", one, two), box("second", three));
    // Sam's own layer is in the box the change made, next to the end of the first one.
    const now = board(box("first1", one), box("second", '<p data-oid="samown">Bring a friend</p>'));
    expect(plan(ARTBOARD, board(box("first1", one)), after, now).kind).toBe("overlap");
  });
});

describe("a file someone emptied since", () => {
  it("stays empty when only the last line's end was changed", () => {
    expect(plan(TEXT, "one\ntwo\n", "one\ntwo", "")).toEqual({ kind: "already gone" });
    expect(plan(CODE, "one\ntwo\n\n\n", "one\ntwo\n", "\n\n")).toEqual({ kind: "already gone" });
  });

  it("gets a deleted line back, with its end", () => {
    expect(without(TEXT, "one\n\ntwo\n", "one\n", "")).toBe("two\n");
  });
});

describe("a sheet", () => {
  const before = 'Company,Amount,Stage\nAcme,100,Open\n"Harbor, Inc.",200,Open\nNorthwind,300,Won\n';

  it("goes back cell by cell", () => {
    const after = before.replace("Acme,100,Open", "Acme,150,Open");
    const now = after.replace("Acme,150,Open", "Acme,150,Lost").replace("Northwind,300,Won", "Northwind,310,Won");
    expect(without(SHEET, before, after, now)).toBe('Company,Amount,Stage\nAcme,100,Lost\n"Harbor, Inc.",200,Open\nNorthwind,310,Won\n');
  });

  it("refuses when the same cell changed again", () => {
    const after = before.replace("Acme,100", "Acme,150");
    expect(plan(SHEET, before, after, after.replace("Acme,150", "Acme,175")).kind).toBe("overlap");
  });

  it("keeps quotes and commas as they were written", () => {
    const after = before.replace('"Harbor, Inc.",200', '"Harbor, Inc.",250');
    const now = after.replace("Acme,100,Open", 'Acme,100,"Open, for now"');
    expect(without(SHEET, before, after, now)).toBe('Company,Amount,Stage\nAcme,100,"Open, for now"\n"Harbor, Inc.",200,Open\nNorthwind,300,Won\n');
    // The cell with the comma is the one that comes back.
    const renamed = before.replace('"Harbor, Inc."', "Harbor");
    expect(without(SHEET, before, renamed, renamed.replace("Acme,100", "Acme,120"))).toBe(before.replace("Acme,100", "Acme,120"));
  });

  it("finds the right cells after someone put a new column in the middle", () => {
    const after = before.replace("Acme,100,Open", "Acme,150,Won");
    const now = 'Company,Owner,Amount,Stage\nAcme,Sam,150,Won\n"Harbor, Inc.",Dana,200,Open\nNorthwind,,300,Won\n';
    expect(without(SHEET, before, after, now)).toBe('Company,Owner,Amount,Stage\nAcme,Sam,100,Open\n"Harbor, Inc.",Dana,200,Open\nNorthwind,,300,Won\n');
  });

  it("finds the right rows after someone sorted them", () => {
    const after = before.replace("Acme,100,Open", "Acme,150,Open");
    const now = 'Company,Amount,Stage\nNorthwind,300,Won\n"Harbor, Inc.",200,Open\nAcme,150,Open\n';
    expect(without(SHEET, before, after, now)).toBe('Company,Amount,Stage\nNorthwind,300,Won\n"Harbor, Inc.",200,Open\nAcme,100,Open\n');
  });

  it("takes added rows out and brings deleted ones back, wherever others wrote", () => {
    const added = `${before}Fernway,400,Open\n`;
    expect(without(SHEET, before, added, `${added}Blue Harbor,500,Open\n`)).toBe(`${before}Blue Harbor,500,Open\n`);
    const deleted = before.replace("Acme,100,Open\n", "");
    expect(without(SHEET, before, deleted, deleted.replace("Northwind,300", "Northwind,330"))).toBe(before.replace("Northwind,300", "Northwind,330"));
  });

  it("refuses when an added row was changed since", () => {
    const added = `${before}Fernway,400,Open\n`;
    expect(plan(SHEET, before, added, added.replace("Fernway,400", "Fernway,450")).kind).toBe("overlap");
  });

  it("knows a row by what is in it when it gets another name", () => {
    // The agent's row with another name isn't gone, and it is Sam's as well by now.
    expect(plan(SHEET, before, `${before}Fernway,400,Open\n`, `${before}Blue Harbor,400,Open\n`).kind).toBe("overlap");
    expect(plan(SHEET, before, `${before}Fernway,,\n`, `${before}Blue Harbor,,\n`).kind).toBe("overlap");
    expect(plan(SHEET, "Company,Amount\nAcme,100\n", "Company,Amount\nAcme,100\nFernway,400\n", "Company,Amount\nAcme,100\nBlue Harbor,400\n").kind).toBe("overlap");
    // The agent set the amount, Sam the name.
    const set = before.replace("Northwind,300", "Northwind,330");
    expect(without(SHEET, before, set, set.replace("Northwind", "Seaside"))).toBe(before.replace("Northwind", "Seaside"));
    // The agent set the name, Sam the amount: gone once it is undone.
    const [renamed, undone] = [before.replace("Northwind", "Seaside"), before.replace("Northwind,300", "Northwind,330")];
    const now = renamed.replace("Seaside,300", "Seaside,330");
    expect(without(SHEET, before, renamed, now)).toBe(undone);
    expect(undoPlan(changed(SHEET, 1, 2), fileNow([{ by: alex, text: before }, { by: agent, text: renamed }, { by: sam, text: now }, { by: sam, text: undone }], { place: at(SHEET) }))).toEqual({ kind: "already gone" });
    // Sam wrote the old name down for another row: two of one name.
    expect(plan(SHEET, before, renamed, `${renamed}Northwind,500,Open\n`).kind).toBe("overlap");
  });

  it("knows a column by what is in it when it gets another name", () => {
    const wider = 'Company,Amount,Stage,Score\nAcme,100,Open,1\n"Harbor, Inc.",200,Open,2\nNorthwind,300,Won,3\n';
    expect(plan(SHEET, before, wider, wider.replace("Score", "Rank")).kind).toBe("overlap");
    const empty = wider.replace(/,\d\n/g, ",\n");
    expect(plan(SHEET, before, empty, empty.replace("Score", "Rank")).kind).toBe("overlap");
    // The agent set the name, Sam an amount below it.
    const [renamed, undone] = [before.replace("Amount", "Value"), before.replace("Acme,100", "Acme,120")];
    const now = renamed.replace("Acme,100", "Acme,120");
    expect(without(SHEET, before, renamed, now)).toBe(undone);
    expect(undoPlan(changed(SHEET, 1, 2), fileNow([{ by: alex, text: before }, { by: agent, text: renamed }, { by: sam, text: now }, { by: sam, text: undone }], { place: at(SHEET) }))).toEqual({ kind: "already gone" });
    // The first column, too: it names the rows.
    const client = before.replace("Company", "Client");
    expect(without(SHEET, before, client, client.replace("Acme,100", "Acme,120"))).toBe(undone);
    // Sam has the old name in use for another column.
    expect(plan(SHEET, before, renamed, 'Company,Value,Stage,Amount\nAcme,100,Open,7\n"Harbor, Inc.",200,Open,8\nNorthwind,300,Won,9\n').kind).toBe("overlap");
  });

  it("doesn't say what got another name and other words in one go is gone", () => {
    const added = `${before}Fernway,400,Open\n`;
    expect(plan(SHEET, before, added, `${before}Blue Harbor,450,Open\n`).kind).toBe("overlap");
    expect(plan(SHEET, before, added, `${before}Blue Harbor,450,Lost\n`).kind).toBe("overlap");
    // Sorted to another place as well: only the amount still tells.
    expect(plan(SHEET, before, added, before.replace("Acme,", "Blue Harbor,400,Lost\nAcme,")).kind).toBe("overlap");
    // The title above the names got another one, too.
    expect(plan(SHEET, "Company,Amount\nAcme,100\n", "Company,Amount\nAcme,100\nFernway,400\n", "Client,Amount\nBlue Harbor,400\n").kind).toBe("overlap");
    // The agent set one amount, Sam gave the column another name and changed all of them.
    const set = before.replace("Acme,100", "Acme,150");
    expect(plan(SHEET, before, set, 'Company,Score,Stage\nAcme,1,Open\n"Harbor, Inc.",2,Open\nNorthwind,3,Won\n').kind).toBe("overlap");
  });

  it("goes on when someone deleted one of the change's rows and wrote a new one somewhere else", () => {
    const added = `${before}Fernway,400,Open\nSeaside,500,Open\n`;
    const now = before.replace("Acme,", "Blue Harbor,900,Lost\nAcme,");
    expect(without(SHEET, before, added, `${now}Seaside,500,Open\n`)).toBe(now);
  });

  it("doesn't bring a column back without a cell whose row it can't find", () => {
    const wide = 'Company,Amount,Owner,Stage\nAcme,100,Sam,Open\n"Harbor, Inc.",200,Dana,Open\nNorthwind,300,Riley,Won\n';
    const narrower = 'Company,Owner,Stage\nAcme,Sam,Open\n"Harbor, Inc.",Dana,Open\nNorthwind,Riley,Won\n';
    // Acme with another name and another stage, sorted to the end. The 100 was its amount.
    expect(plan(SHEET, wide, narrower, 'Company,Owner,Stage\n"Harbor, Inc.",Dana,Open\nNorthwind,Riley,Won\nBlue Harbor,Sam,Lost\n').kind).toBe("overlap");
    // Deleted, and nothing new is there: it takes its amount along.
    expect(without(SHEET, wide, narrower, 'Company,Owner,Stage\n"Harbor, Inc.",Dana,Lost\nNorthwind,Riley,Won\n')).toBe('Company,Amount,Owner,Stage\n"Harbor, Inc.",200,Dana,Lost\nNorthwind,300,Riley,Won\n');
  });

  it("doesn't bring a column back that someone wrote down again under another name", () => {
    const narrower = 'Company,Stage\nAcme,Open\n"Harbor, Inc.",Open\nNorthwind,Won\n';
    expect(plan(SHEET, before, narrower, before.replace("Amount", "Value")).kind).toBe("overlap");
  });

  it("never lets a row stand in it twice", () => {
    const deleted = before.replace("Acme,100,Open\n", "");
    // Sam wrote it down again: the very same row, and one with another amount.
    expect(plan(SHEET, before, deleted, `${deleted}Acme,100,Open\n`).kind).toBe("already gone");
    expect(plan(SHEET, before, deleted, `${deleted}Acme,120,Open\n`).kind).toBe("overlap");
  });

  it("doesn't bring a row back that someone deleted after the change had moved and rewritten it", () => {
    const after = 'Company,Amount,Stage\nNorthwind,310,Lost\nAcme,100,Open\n"Harbor, Inc.",200,Open\n';
    expect(plan(SHEET, before, after, after.replace("Northwind,310,Lost\n", "")).kind).toBe("overlap");
    // Also when the change gave it another name.
    const renamed = after.replace("Northwind,310,Lost", "Northwind Air,300,Won");
    expect(plan(SHEET, before, renamed, renamed.replace("Northwind Air,300,Won\n", "")).kind).toBe("overlap");
    // A row that has nothing to do with the deleted one does come back.
    const other = 'Company,Amount,Stage\nFernway,400,Lost\nAcme,100,Open\n"Harbor, Inc.",200,Open\n';
    expect(without(SHEET, before, other, `${other.replace("Fernway,400,Lost\n", "")}Blue Harbor,500,Open\n`)).toBe(`${before}Blue Harbor,500,Open\n`);
  });

  it("takes a column out again, but not when someone wrote in it", () => {
    const wider = 'Company,Amount,Stage,Score\nAcme,100,Open,1\n"Harbor, Inc.",200,Open,2\nNorthwind,300,Won,3\n';
    expect(without(SHEET, before, wider, wider.replace("Acme,100", "Acme,120"))).toBe(before.replace("Acme,100", "Acme,120"));
    expect(plan(SHEET, before, wider, wider.replace("Won,3", "Won,9")).kind).toBe("overlap");
    expect(plan(SHEET, before, wider, `${wider}Fernway,400,Open,7\n`).kind).toBe("overlap");
  });

  it("brings a column back where it stood", () => {
    const narrower = 'Company,Stage\nAcme,Open\n"Harbor, Inc.",Open\nNorthwind,Won\n';
    const now = `${narrower.replace("Acme,Open", "Acme,Lost")}Fernway,Open\n`;
    expect(without(SHEET, before, narrower, now)).toBe(`${before.replace("Acme,100,Open", "Acme,100,Lost")}Fernway,,Open\n`);
  });

  it("never writes into a new column what an old one held", () => {
    // The agent emptied the notes, someone deleted that column, and someone else made a new one there.
    const before = "name,notes,price\nTea,Green,4\n";
    expect(plan(SHEET, before, "name,notes,price\nTea,,4\n", "name,owner,price\nTea,,4\n").kind).toBe("overlap");
  });

  it("puts the order back when sorting was the change", () => {
    const sorted = 'Company,Amount,Stage\nNorthwind,300,Won\n"Harbor, Inc.",200,Open\nAcme,100,Open\n';
    expect(without(SHEET, before, sorted, sorted.replace("Acme,100", "Acme,120"))).toBe(before.replace("Acme,100", "Acme,120"));
  });

  it("reads tabs in a TSV", () => {
    const tabs = (text: string) => text.replace(/,/g, "\t");
    const plain = "Company,Amount\nAcme,100\nNorthwind,300\n";
    const after = plain.replace("Acme,100", "Acme,150");
    expect(without("/Sales/pipeline.tsv", tabs(plain), tabs(after), tabs(after.replace("300", "310")))).toBe(tabs(plain.replace("300", "310")));
  });

  it("keeps Windows line ends and a missing last one", () => {
    const windows = before.replace(/\n/g, "\r\n").replace(/\r\n$/, "");
    const after = windows.replace("Acme,100", "Acme,150");
    expect(without(SHEET, windows, after, after.replace("Northwind,300", "Northwind,310"))).toBe(windows.replace("Northwind,300", "Northwind,310"));
  });
});

describe("files that aren't text", () => {
  it("only go back when nothing changed since", () => {
    for (const path of ["/Sales/budget.xlsx", "/Marketing/hero.png", "/Legal/terms.pdf", "/Marketing/cut.mp4"]) {
      const now = fileNow([{ by: alex, text: "one" }, { by: agent, text: "two" }, { by: sam, text: "three" }], { place: at(path) });
      expect(undoPlan(changed(path, 1, 2), now)).toEqual({ kind: "can't", why: "whole file" });
      // Someone put the old one back already.
      const back = fileNow([{ by: alex, text: "one" }, { by: agent, text: "two" }, { by: sam, text: "one" }], { place: at(path) });
      expect(undoPlan(changed(path, 1, 2), back)).toEqual({ kind: "already gone" });
    }
  });

  it("is a text, too, that is too big or turns out not to be one", () => {
    const now = fileNow([{ by: alex, text: "one" }, { by: agent, text: "two" }, { by: sam, text: "three" }], { isWhole: true, texts: new Map() });
    expect(undoPlan(changed(PAGE, 1, 2), now)).toEqual({ kind: "can't", why: "whole file" });
    expect(undoPlan(changed(PAGE, 2, 3), now)).toEqual({ kind: "put back", version: 2 });
  });

  it("is what a text turns into when it can't be read as text", () => {
    const now = fileNow([{ by: alex, text: "one" }, { by: agent, text: "two" }, { by: sam, text: "three" }], { texts: new Map([[2, "two"], [3, "three"]]) });
    expect(undoPlan(changed(PAGE, 1, 2), now)).toEqual({ kind: "can't", why: "unreadable" });
  });
});

describe("one run with two stretches in a file", () => {
  const start = page("One.", "Two.", "Three.", "Four.");
  const first = start.replace("One.", "The agent's one.");
  const between = first.replace("Three.", "Sam's three.");
  const second = between.replace("Four.", "The agent's four.");
  const saves: Saved[] = [
    { by: alex, text: start },
    { by: agent, text: first },
    { by: sam, text: between },
    { by: agent, text: second },
  ];

  it("tells them apart by who saved, and which run", () => {
    const versions = fileNow(saves).versions;
    expect(stretchesOf(changed(PAGE, 1, 4), versions)).toEqual([
      { from: 3, to: 4 },
      { from: 1, to: 2 },
    ]);
    const other = { ...agent, runId: "run-2" };
    const runs = fileNow([{ by: alex, text: "a" }, { by: agent, text: "b" }, { by: other, text: "c" }, { by: agent, text: "d" }]).versions;
    expect(stretchesOf(changed(PAGE, 1, 4), runs)).toEqual([
      { from: 3, to: 4 },
      { from: 1, to: 2 },
    ]);
    // Versions without a run (older ones) go by person and agent.
    const old = { ...agent, runId: null };
    const older = fileNow([{ by: alex, text: "a" }, { by: old, text: "b" }, { by: old, text: "c" }]).versions;
    expect(stretchesOf(changed(PAGE, 1, 3), older)).toEqual([{ from: 1, to: 3 }]);
  });

  it("undoes both and keeps what was saved in between", () => {
    expect(undoPlan(changed(PAGE, 1, 4), fileNow(saves))).toEqual({ kind: "merge", text: start.replace("Three.", "Sam's three.") });
    // And what came after.
    const later = [...saves, { by: sam, text: second.replace("Two.", "Sam's two.") }];
    expect(undoPlan(changed(PAGE, 1, 4), fileNow(later))).toEqual({ kind: "merge", text: start.replace("Three.", "Sam's three.").replace("Two.", "Sam's two.") });
  });

  it("does all of it or nothing", () => {
    const later = [...saves, { by: sam, text: second.replace("The agent's one.", "Sam's one.") }];
    expect(undoPlan(changed(PAGE, 1, 4), fileNow(later)).kind).toBe("overlap");
  });

  it("doesn't bring back what the run only moved, when someone deleted it at its new place", () => {
    const cut = start.replace("Two.\n\n", "");
    const pasted = `${cut.replace("Three.", "Sam's three.")}\nTwo.\n`;
    const moved: Saved[] = [
      { by: alex, text: start },
      { by: agent, text: cut },
      { by: sam, text: cut.replace("Three.", "Sam's three.") },
      { by: agent, text: pasted },
    ];
    expect(undoPlan(changed(PAGE, 1, 4), fileNow([...moved, { by: sam, text: pasted.replace("\nTwo.\n", "") }])).kind).toBe("overlap");
  });

  it("does the same with a row of a sheet, whether its first cell names it or not", () => {
    for (const other of ["Northwind,300", "Acme,300"]) {
      const sheet = `Company,Amount\nAcme,100\nFernway,200\n${other}\n`;
      const cut = sheet.replace("Acme,100\n", "");
      const saves: Saved[] = [
        { by: alex, text: sheet },
        { by: agent, text: cut },
        { by: sam, text: cut.replace("Fernway,200", "Fernway,250") },
        { by: agent, text: `${cut.replace("Fernway,200", "Fernway,250")}Acme,100\n` },
        { by: sam, text: cut.replace("Fernway,200", "Fernway,260") },
      ];
      expect(undoPlan(changed(SHEET, 1, 4), fileNow(saves, { place: at(SHEET) })).kind, other).toBe("overlap");
    }
  });
});

describe("what is not gone yet", () => {
  /** What everyone saved, one after another. The agent's work is all from version 1 to `to`. */
  const planOf = (path: string, to: number, ...saves: Array<[FileVersion["createdBy"], string]>) => undoPlan(changed(path, 1, to), fileNow(saves.map(([by, text]) => ({ by, text })), { place: at(path) }));

  it("is a paragraph that still stands where the change moved it, though all it wrote is gone", () => {
    const start = page("One.", "Two.", "Three.");
    const moved = page("Three.", "One.", "Two.", "The agent's end.");
    const twice = page("Three.", "Three.", "One.", "Two.", "The agent's end.");
    expect(planOf(PAGE, 2, [alex, start], [agent, moved], [sam, twice], [sam, page("Three.", "Three.", "One.", "Two.")]).kind).toBe("overlap");
  });

  it("is a paragraph the run took out and put somewhere else later", () => {
    const start = page("One.", "Two.", "Three.");
    const rewritten = page("Something else by Sam.", "Two.", "Three.");
    expect(planOf(PAGE, 4, [alex, start], [agent, start.replace("One.", "The agent's one.")], [sam, rewritten], [agent, `${rewritten}\nOne.\n`]).kind).toBe("overlap");
  });

  it("is a paragraph of the run that someone changed while it was still at work", () => {
    const start = page("One.", "Two.");
    const wrote = page("One.", "We open the store in Austin on Friday.", "Two.");
    const reworded = wrote.replace("on Friday", "on Monday");
    expect(planOf(PAGE, 4, [alex, start], [agent, wrote], [sam, reworded], [agent, `${reworded}\nAnd one more.\n`], [sam, reworded]).kind).toBe("overlap");
  });

  it("is a row of the run that someone changed while it was still at work", () => {
    const hours = (...rows: string[]) => `Day,Who,What,Hours\n${rows.join("\n")}\n`;
    const start = ["Monday,Alex,Calls,2", "Monday,Alex,Mail,3"];
    const [wrote, changedIt, last] = ["Monday,Sam,Fair in Austin,5", "Monday,Sam,Fair in Austin,6", "Tuesday,Casey,Print,1"];
    expect(
      planOf(SHEET, 4, [alex, hours(...start)], [agent, hours(...start, wrote)], [sam, hours(...start, changedIt)], [agent, hours(...start, changedIt, last)], [sam, hours(...start, changedIt)]).kind,
    ).toBe("overlap");
  });

  it("is not what an older part of the run took out, when that is back", () => {
    const [start, first] = [page("One two.\nThe last line of it.", "Three."), page("Four five.\nThe last line of it.", "Three.")];
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, start],
      [agent, first],
      [sam, `${first}\nBy Sam.\n`],
      [agent, `${first}\nBy Sam.\n\nSix seven.\nThe last line of it.\n`],
    ];
    expect(planOf(PAGE, 4, ...saves)).toEqual({ kind: "merge", text: `${start}\nBy Sam.\n` });
    expect(planOf(PAGE, 4, ...saves, [sam, `${start}\nBy Sam.\n`]).kind).toBe("already gone");
  });

  it("is not what the run had taken from someone else, when that is back", () => {
    const [first, second] = ["We open in Austin on Friday.", "We open in Austin on Monday."];
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, page(first, "Two.")],
      [agent, page(first, "Two.", "By the agent.")],
      [sam, page(second, "Two.", "By the agent.")],
      [agent, page("Two.", "By the agent.")],
      [sam, page("Two.", "By the agent.", "By Sam.")],
      [agent, page(first, "Two.", "By the agent.", "By Sam.")],
    ];
    const undone = page(second, "Two.", "By Sam.");
    expect(planOf(PAGE, 6, ...saves)).toEqual({ kind: "merge", text: undone });
    expect(planOf(PAGE, 6, ...saves, [sam, undone]).kind).toBe("already gone");
    // Put back, and undone once more.
    expect(planOf(PAGE, 6, ...saves, [sam, undone], [sam, saves[5]![1]])).toEqual({ kind: "merge", text: undone });
  });

  it("can be undone again after it was put back, also when someone wrote something much like it", () => {
    const [was, wrote, bySam, reworded] = ["Doors open at nine.", "The music starts at nine.", "Doors open at nine.", "Doors open at ten."].map((line) => `${line}\nBring a friend.`) as [string, string, string, string];
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, page(was, "Two.")],
      [agent, page(wrote, "Two.")],
      [sam, page(bySam, wrote, "Two.")],
      [sam, page(reworded, wrote, "Two.")],
      [agent, page(wrote, "Two.")],
    ];
    const undone = page(reworded, was, "Two.");
    expect(planOf(PAGE, 5, ...saves)).toEqual({ kind: "merge", text: undone });
    expect(planOf(PAGE, 5, ...saves, [sam, undone], [sam, page(wrote, "Two.")])).toEqual({ kind: "merge", text: undone });
  });

  it("isn't what someone copied and changed after they had written it down again", () => {
    const [venue, chairs] = ["- [ ] Book the venue in Austin", "- [ ] Ask for chairs"];
    const list = (...items: string[]) => `${items.join("\n")}\n`;
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, list(venue, chairs)],
      [agent, list(chairs)],
      [sam, list(chairs, venue)],
      [sam, list(venue, chairs, `${venue} by Friday`)],
      [sam, list(chairs, `${venue} by Friday`)],
    ];
    expect(planOf(PAGE, 2, ...saves).kind).toBe("overlap");
  });

  it("is a paragraph that was reworded twice, though the first wording stood there again for a while", () => {
    const [wrote, second, third] = ["Doors open at nine in Austin.", "Doors open at ten in Austin.", "Doors open at noon in Austin."];
    expect(
      planOf(
        PAGE,
        2,
        [alex, page("One.", "Two.")],
        [agent, page("One.", wrote, "Two.")],
        [sam, page("One.", second, "Two.")],
        [sam, page(wrote, "One.", third, "Two.")],
        [sam, page("One.", third, "Two.")],
      ).kind,
    ).toBe("overlap");
  });

  it("is a layer that someone deleted and put back somewhere else, with another color", () => {
    const board = (...lines: string[]) => ['<div data-artboard data-oid="herosq01" data-name="Hero" data-preset="square" data-x="0" data-y="0" style="width: 400px">', ...lines, "</div>", ""].join("\n");
    const box = (...lines: string[]) => ['  <div data-oid="group1">', ...lines.map((line) => `    ${line}`), "  </div>"];
    const [doors, friend] = ['<p data-oid="doors1">Doors at nine.</p>', '<p data-oid="friend" style="color: navy">Bring a friend.</p>'];
    expect(
      planOf(
        ARTBOARD,
        2,
        [alex, board(...box(doors))],
        [agent, board(...box(doors, friend))],
        [sam, board(...box(doors))],
        [sam, board(...box(doors), `  ${friend}`)],
        [sam, board(...box(doors), `  ${friend.replace("navy", "red")}`)],
      ).kind,
    ).toBe("overlap");
  });

  it("isn't a row that got its old name back, whatever else someone wrote in it", () => {
    const sheet = (...rows: string[]) => `Company,Amount\n${rows.join("\n")}\n`;
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, sheet("Acme,100", "Northwind,300")],
      [agent, sheet("Acme,100", "Seaside,300")],
      [sam, sheet("Acme,100", "Seaside,", "Fernway,400")],
    ];
    const undone = sheet("Acme,100", "Northwind,", "Fernway,400");
    expect(planOf(SHEET, 2, ...saves)).toEqual({ kind: "merge", text: undone });
    expect(planOf(SHEET, 2, ...saves, [sam, undone]).kind).toBe("already gone");
  });

  it("isn't a row that someone wrote down again after it had got another name and was deleted", () => {
    const sheet = (...rows: string[]) => `Company,Amount\n${rows.join("\n")}\n`;
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, sheet("Acme,100")],
      [agent, sheet("Acme,100", "Fernway,400")],
      [sam, sheet("Acme,100", "Fernway,")],
      [sam, sheet("Acme,100", "Blue Harbor,")],
      [sam, sheet("Acme,100")],
      [sam, sheet("Acme,100", "Fernway,400", "Seaside,500")],
    ];
    const undone = sheet("Acme,100", "Seaside,500");
    expect(planOf(SHEET, 2, ...saves)).toEqual({ kind: "merge", text: undone });
    expect(planOf(SHEET, 2, ...saves, [sam, undone]).kind).toBe("already gone");
  });

  it("isn't a row that made room for another one and was written down again", () => {
    const sheet = (...rows: string[]) => `Company,Amount\n${rows.join("\n")}\n`;
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, sheet("Acme,100")],
      [agent, sheet("Acme,100", "Fernway,400")],
      [sam, sheet("Acme,100", "Blue Harbor,300")],
      [sam, sheet("Acme,100", "Blue Harbor,300", "Fernway,400")],
    ];
    // As it was before Fernway came back. Back then Blue Harbor could have been Fernway, now it can't.
    const undone = sheet("Acme,100", "Blue Harbor,300");
    expect(planOf(SHEET, 2, ...saves.slice(0, 3)).kind).toBe("overlap");
    expect(planOf(SHEET, 2, ...saves)).toEqual({ kind: "merge", text: undone });
    expect(planOf(SHEET, 2, ...saves, [sam, undone]).kind).toBe("already gone");
  });

  it("isn't a row that got another name in the same go as an amount in the one below", () => {
    const sheet = (...rows: string[]) => `Company,Amount,Note\n${rows.join("\n")}\n`;
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, sheet("Acme,100,", "Fernway,200,")],
      [agent, sheet("Acme,100,", "Fernway,200,Call on Monday")],
      [sam, sheet("Blue Harbor,100,", "Fernway,250,Call on Monday")],
      [agent, sheet("Fernway,250,Call on Monday", "Acme,100,")],
    ];
    const undone = sheet("Blue Harbor,100,", "Fernway,250,");
    expect(planOf(SHEET, 4, ...saves)).toEqual({ kind: "merge", text: undone });
    expect(planOf(SHEET, 4, ...saves, [sam, undone]).kind).toBe("already gone");
  });

  it("is a column with an amount whose row got another name between two turns of the run", () => {
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, "Company,Stage,Amount\nAcme,,100\nFernway,Won,200\n"],
      [agent, "Company,Stage\nAcme,\nFernway,Won\n"],
      [sam, "Company,Stage\nBlue Harbor,\nFernway,Won\n"],
      [agent, "Company,Stage\nAcme,\nFernway,Lost\n"],
    ];
    // Without the run Blue Harbor is there again. The 100 was Acme's, and nobody can tell whether that is it.
    expect(planOf(SHEET, 4, ...saves).kind).toBe("overlap");
  });

  it("is an order of rows, and once that is back it is gone", () => {
    const sheet = (...rows: string[]) => `Company,Amount\n${rows.join("\n")}\n`;
    const [acme, fernway, northwind, umbrella] = ["Acme,100", "Fernway,200", "Northwind,300", "Umbrella,400"];
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, sheet(acme, fernway, northwind)],
      [agent, sheet(northwind, fernway, acme)],
      [sam, sheet(northwind, fernway, acme, umbrella)],
      [agent, sheet(acme, umbrella, fernway, northwind)],
      [sam, sheet(acme, umbrella, fernway, northwind, "Initech,500")],
    ];
    const undone = planOf(SHEET, 4, ...saves);
    expect(undone).toEqual({ kind: "merge", text: sheet(acme, fernway, northwind, umbrella, "Initech,500") });
    expect(planOf(SHEET, 4, ...saves, [sam, sheet(acme, fernway, northwind, umbrella, "Initech,500")]).kind).toBe("already gone");
  });
});

describe("what someone wrote back after the run had taken it out itself", () => {
  const sheet = (...rows: string[]) => `Company,Contact,Amount\n${rows.join("\n")}\n`;
  const planOf = (...saves: Array<[FileVersion["createdBy"], string]>) => undoPlan(changed(SHEET, 1, 4), fileNow(saves.map(([by, text]) => ({ by, text })), { place: at(SHEET) }));

  it("stays: a cell", () => {
    const [fernway, later] = ["Fernway,Riley,200", "Fernway,Riley,250"];
    // The agent named Dana, then deleted the row. Sam wrote all of it down again.
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, sheet("Acme,,100", fernway)],
      [agent, sheet("Acme,Dana,100", fernway)],
      [sam, sheet("Acme,Dana,100", later)],
      [agent, sheet(later)],
      [sam, sheet(later, "Acme,Dana,100")],
    ];
    expect(planOf(...saves).kind).toBe("overlap");
  });

  it("stays: a row as the run first had it", () => {
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, sheet("Acme,Dana,100", "Fernway,Riley,200")],
      [agent, sheet("Acme,Dana,100", "Fernway,Riley,200", "Umbrella,Casey,300")],
      [sam, sheet("Acme,Dana,150", "Fernway,Riley,200", "Umbrella,Casey,300")],
      [agent, sheet("Acme,Dana,150", "Fernway,Riley,200", "Umbrella,Drew,300")],
      [sam, sheet("Acme,Dana,150", "Fernway,Riley,200")],
      [sam, sheet("Acme,Dana,150", "Fernway,Riley,200", "Umbrella,Casey,300")],
    ];
    expect(planOf(...saves).kind).toBe("overlap");
  });

  it("stays: a row of a sheet whose rows have no names", () => {
    const hours = (...rows: string[]) => `Day,Hours\n${rows.join("\n")}\n`;
    const saves: Array<[FileVersion["createdBy"], string]> = [
      [alex, hours("Monday,2", "Monday,3")],
      [agent, hours("Monday,2", "Monday,3", "Monday,5")],
      [sam, hours("Monday,2", "Monday,4", "Monday,5")],
      [agent, hours("Monday,2", "Monday,4", "Tuesday,1")],
      [sam, hours("Monday,2", "Monday,4", "Tuesday,1", "Monday,5")],
    ];
    const plan = planOf(...saves);
    if (plan.kind === "merge") expect(plan.text).toBe(hours("Monday,2", "Monday,4", "Monday,5"));
    else expect(plan.kind).toBe("overlap");
  });
});

describe("what the file said in between", () => {
  const before = page("# Launch", "Send the invoice to Acme on Friday.", "## Goals", "10,000 sign-ups.");
  const deleted = page("# Launch", "## Goals", "10,000 sign-ups.");
  /** Alex wrote it, the agent changed it, and the rest came later. */
  const story = (path: string, ...texts: string[]) => fileNow(texts.map((text, index) => ({ by: index === 0 ? alex : index === 1 ? agent : sam, text })), { place: at(path) });

  it("a paragraph that came back and was changed then doesn't come back a second time", () => {
    const changedAgain = before.replace("on Friday", "on Monday");
    expect(undoPlan(changed(PAGE, 1, 2), story(PAGE, before, deleted, before, changedAgain))).toEqual({ kind: "overlap" });
    // Something like it that Sam wrote on their own stays, and the old one comes back.
    const own = page("# Launch", "## Goals", "10,000 sign-ups.", "Send the invoice to Umbrella on Friday.");
    expect(undoPlan(changed(PAGE, 1, 2), story(PAGE, before, deleted, own))).toEqual({
      kind: "merge",
      text: page("# Launch", "Send the invoice to Acme on Friday.", "## Goals", "10,000 sign-ups.", "Send the invoice to Umbrella on Friday."),
    });
  });

  it("asks for the texts that could settle it, a few at a time", () => {
    const own = page("# Launch", "## Goals", "10,000 sign-ups.", "Send the invoice to Umbrella on Friday.");
    const drafts = Array.from({ length: 60 }, (_, index) => page("# Launch", "## Goals", `${10_000 + index} sign-ups.`));
    const lines = Array.from({ length: 60 }, (_, index) => own.replace("10,000", `${20_000 + index}`));
    const all = story(PAGE, before, deleted, ...drafts, ...lines, own);
    const read = new Map([1, 2, all.versions[0]!.version].map((version) => [version, all.texts.get(version)!]));
    let rounds = 0;
    for (; rounds < 10; rounds++) {
      const next = undoPlan(changed(PAGE, 1, 2), { ...all, texts: read });
      if (next.kind !== "overlap") {
        expect(next.kind).toBe("merge");
        break;
      }
      expect(next.look!.length).toBeGreaterThan(0);
      expect(next.look!.length).toBeLessThanOrEqual(12);
      for (const version of next.look!) {
        expect(read.has(version)).toBe(false);
        read.set(version, all.texts.get(version)!);
      }
    }
    expect(rounds).toBe(2);
    expect(read.size).toBeLessThan(30);
  });

  it("asks for none when only one answer is left", () => {
    // The same words, changed: no text in between could say anything else.
    const after = before.replace("on Friday", "on Thursday");
    const later = after.replace("## Goals", "## What we want");
    const now = story(PAGE, before, after, later, after.replace("Acme on Thursday", "Umbrella on Thursday"));
    expect(undoPlan(changed(PAGE, 1, 2), { ...now, texts: new Map([...now.texts].filter(([version]) => version !== 3)) })).toEqual({ kind: "overlap" });
  });

  it("a paragraph the change only moved and reworded stays deleted when someone deleted it", () => {
    const moved = page("# Launch", "## Goals", "10,000 sign-ups.", "Send the invoice to Acme on Monday.");
    expect(undoPlan(changed(PAGE, 1, 2), story(PAGE, before, moved, deleted)).kind).toBe("overlap");
  });

  it("a second copy that someone reworded isn't gone", () => {
    const list = "- [ ] Call Acme\n";
    expect(undoPlan(changed(PAGE, 1, 2), story(PAGE, list, `${list}${list}`, `${list}- [ ] Call Acme again\n`)).kind).toBe("overlap");
  });
});

describe("lines that say the same", () => {
  it("never takes out the last of two, when someone else took one out and nothing says which", () => {
    const [before, after] = [page("# Launch", "## Questions", "We launch on Friday."), page("## Questions", "## Questions", "We launch on Friday.", "- Pricing")];
    expect(plan(PAGE, before, after, page("## Questions", "We launch on Friday.", "- Pricing")).kind).toBe("overlap");
    // What stood between them went too.
    expect(plan(TEXT, "Goals\nTBD\nThanks!\n", "Thanks!\nTBD\nThanks!\n", "Thanks!\n").kind).toBe("overlap");
    // Here the line between them says it: Sam's edit was to the lower one.
    const doubled = page("- Pricing", "Friday.", "- Pricing", "Bye.");
    expect(without(PAGE, page("Friday.", "- Pricing", "Bye."), doubled, page("- Pricing", "Friday.", "- Prices", "Bye."))).toBe(page("Friday.", "- Prices", "Bye."));
  });

  it("is never called gone while a rule, a bracket or a line it wrote twice is still there", () => {
    const ruled = [page("# Launch", "- TBD", "Send the invoice.", "- [ ] Call Acme"), page("# Launch", "- TBD", "Send the invoice.", "---"), page("# Launch", "Send the invoice.", "Thanks!", "---", "- [ ] Call Acme")] as const;
    expect(plan(PAGE, ...ruled).kind).toBe("overlap");
    const [text, price] = ["One.\nTwo.\n", "The price is 12.99 a month.\n"];
    expect(plan(TEXT, `${price}${text}`, `${price}${price}${text}${price}`, `${price}${price}${text}${price}Three.\n`)).toEqual({ kind: "merge", text: `${price}${text}Three.\n` });
    expect(plan(CODE, "a();\nb();\n", "a();\n}\n", "a();\nb();\nc();\n}\n").kind).toBe("overlap");
  });

  it("keeps the last of two rows of a sheet, also when it is undone twice", () => {
    const [head, acme, lee] = ["Name,Status,Owner\n", "Acme,open,Sam\n", '"Smith, Lee",won,Dana\n'];
    // The agent wrote both once more. Someone took one of Lee's out.
    const [before, after] = [`${head}${acme}${lee}`, `${head}${acme}${acme}${lee}${lee}`];
    expect(without(SHEET, before, after, `${head}${acme}${acme}${lee}`)).toBe(before);
    // Sorted, undone, and undone again: Acme stays.
    const later = `${head}${lee}${acme}${acme}`;
    const once = without(SHEET, before, `${head}${acme}${acme}${lee}`, later);
    expect(once).toBe(`${head}${lee}${acme}`);
    expect(plan(SHEET, before, `${head}${acme}${acme}${lee}`, once)).toEqual({ kind: "already gone" });
  });

  it("never mixes two entries of a list that look alike", () => {
    const list = (...entries: Array<[string, string, string]>) => `${JSON.stringify(entries.map(([name, status, owner]) => ({ name, status, owner })), null, 2)}\n`;
    const [dana, sam, riley] = [["Globex", "", "Dana"], ["Globex", "", "Sam"], ["Acme", "lost", "Riley"]] as Array<[string, string, string]>;
    // Between the same lines it can't be told which of them the agent took out, and Sam gave the entry that is left another name.
    expect(plan(JSON_FILE, list(dana, sam, riley), list(sam, riley), list(["Acme", "", "Sam"], riley)).kind).toBe("overlap");
    expect(without(JSON_FILE, list(dana, sam, riley), list(sam, riley), list(sam, ["Acme", "won", "Riley"]))).toBe(list(dana, sam, ["Acme", "won", "Riley"]));
  });

  it("knows a paragraph again when someone put a rule on top of the page", () => {
    const before = page("# Launch", "We launch on Friday.", "Thanks!", "---", "Send the invoice.", "- [x] Call Acme");
    const after = page("Send the invoice.", "The price is 14.99 a month.", "# Launch", "We launch on Friday.", "Thanks!", "---", "- [x] Call Acme");
    const undone = plan(PAGE, before, after, page("---", "Send the invoice.", "The price is 14.99 a month.", "# Launch", "We launch on Friday.", "Thanks!", "---", "- [x] Call Acme"));
    expect(undone.kind).not.toBe("already gone");
    if (undone.kind === "merge") expect(undone.text).toBe(`---\n\n${before}`);
    // Nothing comes twice, on whichever side of a rule it stands now.
    const again = plan(PAGE, page("# Launch", "---", "- Pricing", "---", "We launch on Thursday."), page("---", "- Pricing", "---", "# Launch"), page("We launch on Friday.", "---", "# Launch"));
    if (again.kind === "merge") expect(again.text.match(/- Pricing/g)).toHaveLength(1);
    expect(plan(PAGE, page("One.", "Two."), page("One.", "The agent's two."), page("---", "One.", "The agent's two."))).toEqual({ kind: "merge", text: page("---", "One.", "Two.") });
  });
});

describe("a change that only says what was there before", () => {
  it("is the agent's first one after that", () => {
    const [before, after, later] = [page("One.", "Two."), page("The agent's one.", "Two."), page("The agent's one.", "Sam's two.")];
    const line: Change = { nodeId: "n1", path: PAGE, kind: "changed", from: 1, to: null };
    const now = fileNow([{ by: alex, text: before }, { by: agent, text: after }, { by: sam, text: later }]);
    expect([...wantedTexts(line, now)].sort()).toEqual([1, 2, 3]);
    expect(undoPlan(line, now)).toEqual({ kind: "merge", text: page("One.", "Sam's two.") });
    // Sam saved just before the agent did: that isn't the agent's change.
    const between = fileNow([{ by: alex, text: before }, { by: sam, text: page("One.", "Sam's two.") }, { by: agent, text: later }]);
    expect(undoPlan(line, between)).toEqual({ kind: "put back", version: 2 });
    // Nothing came after it, so it is still as it was.
    expect(undoPlan({ ...line, from: 3 }, now)).toEqual({ kind: "already gone" });
  });

  it("is nobody else's, when the agent saved nothing", () => {
    // The agent moved a task to Done that was in Done. Sam saved it after that.
    const now = fileNow([{ by: alex, text: page("One.") }, { by: sam, text: page("Sam's one.") }]);
    expect(undoPlan({ nodeId: "n1", path: PAGE, kind: "changed", from: 1, to: null }, now)).toEqual({ kind: "already gone" });
  });
});

describe("a file the change made", () => {
  const made: Change = { nodeId: "n1", path: "/Marketing/exports-article.md", kind: "made", from: null, to: 1 };

  it("is deleted, and says who changed it since", () => {
    expect(undoPlan(made, fileNow([{ by: agent, text: "a" }]))).toEqual({ kind: "delete", changedBy: [] });
    const later = fileNow([{ by: agent, text: "a" }, { by: sam, text: "b" }, { by: agent, text: "c" }, { by: sam, text: "d" }, { by: alex, text: "e" }]);
    expect(undoPlan(made, later)).toEqual({ kind: "delete", changedBy: [alex, sam] });
  });

  it("names only those who changed it after it came back, when bringing it back is what is undone", () => {
    const versions = fileNow([{ by: alex, text: "one" }, { by: sam, text: "two" }]);
    expect(undoPlan({ ...made, from: 2, to: 2 }, versions)).toEqual({ kind: "delete", changedBy: [] });
    const later = fileNow([{ by: alex, text: "one" }, { by: sam, text: "two" }, { by: alex, text: "three" }]);
    expect(undoPlan({ ...made, from: 2, to: 2 }, later)).toEqual({ kind: "delete", changedBy: [alex] });
  });

  it("reads 0 as made here, as a run's files say it", () => {
    expect(undoPlan({ ...made, kind: "changed", from: 0 }, fileNow([{ by: agent, text: "a" }]))).toEqual({ kind: "delete", changedBy: [] });
  });

  it("doesn't say it is gone when it only can't be seen", () => {
    const gone = fileNow([], { place: null });
    expect(undoPlan(made, gone)).toEqual({ kind: "can't", why: "not there" });
    expect(undoPlan(made, { ...gone, deleted: true })).toEqual({ kind: "already gone" });
  });
});

describe("a file the change deleted", () => {
  const gone: Change = { nodeId: "n1", path: PAGE, kind: "deleted", from: 3, to: null };

  it("comes back, when the service can do that", () => {
    expect(undoPlan(gone, fileNow([], { place: null }))).toEqual({ kind: "bring back" });
    expect(undoPlan(gone, fileNow([], { place: null, bringsBack: false }))).toEqual({ kind: "can't", why: "stays deleted" });
    expect(undoPlan(gone, fileNow([{ by: alex, text: "a" }]))).toEqual({ kind: "already gone" });
  });
});

describe("a file the change renamed or moved", () => {
  const place = (parentId: string, folder: string, name: string) => ({ parentId, name, path: `${folder}/${name}` });
  const renamed: Change = { nodeId: "n1", path: "/Marketing/plan-final.md", kind: "moved", from: null, to: null, before: { parentId: "marketing", name: "plan.md" } };
  const moved: Change = { nodeId: "n1", path: "/Marketing/Launch/plan.md", kind: "moved", from: null, to: null, before: { parentId: "marketing", name: "plan.md" } };
  const standing = (where: FileNow["place"]) => fileNow([{ by: alex, text: "a" }], { place: where });

  it("goes back to its old name and folder", () => {
    expect(undoPlan(renamed, standing(place("marketing", "/Marketing", "plan-final.md")))).toEqual({ kind: "move back", to: { parentId: "marketing", name: "plan.md" } });
    expect(undoPlan(moved, standing(place("launch", "/Marketing/Launch", "plan.md")))).toEqual({ kind: "move back", to: { parentId: "marketing", name: "plan.md" } });
  });

  it("is already gone when it is back there", () => {
    expect(undoPlan(renamed, standing(place("marketing", "/Marketing", "plan.md")))).toEqual({ kind: "already gone" });
  });

  it("refuses when someone renamed or moved it again", () => {
    expect(undoPlan(renamed, standing(place("marketing", "/Marketing", "plan-v3.md"))).kind).toBe("overlap");
    expect(undoPlan(moved, standing(place("sales", "/Sales", "plan.md"))).kind).toBe("overlap");
  });

  it("keeps a new name when only the folder goes back, and the other way around", () => {
    // Moved by the change, renamed by someone later.
    expect(undoPlan(moved, standing(place("launch", "/Marketing/Launch", "launch-plan.md")))).toEqual({ kind: "move back", to: { parentId: "marketing", name: "launch-plan.md" } });
    // Renamed by the change, moved by someone later: only when the caller says where it was right after the change.
    const known: Change = { ...renamed, after: { parentId: "marketing", name: "plan-final.md" } };
    expect(undoPlan(known, standing(place("sales", "/Sales", "plan-final.md")))).toEqual({ kind: "move back", to: { parentId: "sales", name: "plan.md" } });
    expect(undoPlan(renamed, standing(place("sales", "/Sales", "plan-final.md"))).kind).toBe("overlap");
  });

  it("can't be done for a file that isn't there, or without its old place", () => {
    expect(undoPlan(renamed, standing(null))).toEqual({ kind: "can't", why: "not there" });
    expect(undoPlan({ ...renamed, before: undefined }, standing(place("marketing", "/Marketing", "plan-final.md")))).toEqual({ kind: "can't", why: "no old place" });
  });
});

describe("a change to a file that isn't there now", () => {
  it("says so, and never that the change is gone", () => {
    expect(undoPlan(changed(PAGE, 1, 2), fileNow([], { place: null }))).toEqual({ kind: "can't", why: "not there" });
    expect(undoPlan(changed(PAGE, 1, 2), fileNow([], { place: null, deleted: true }))).toEqual({ kind: "can't", why: "deleted" });
  });
});

describe("the version before it", () => {
  it("has to be there", () => {
    // Only the newest versions are left: the one before the change isn't among them.
    const now = fileNow([{ by: alex, text: "a" }, { by: agent, text: "b" }]);
    expect(undoPlan(changed(PAGE, 1, 2), { ...now, versions: now.versions.filter((version) => version.version !== 1) })).toEqual({ kind: "can't", why: "unreadable" });
  });
});
