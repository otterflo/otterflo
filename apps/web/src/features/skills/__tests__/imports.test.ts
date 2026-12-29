import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import { type DropLike, type DroppedEntry, readDrop } from "../dropped";
import { checkedLine, importedLine } from "../import-dialog";
import type { SkillPlace } from "../places";
import type { Skill, SkillImport } from "../types";
import { waitForImport } from "../wait-for-import";

/*
 * An import from the drop to its end: what is read out of a dropped folder, how long it is waited for,
 * and what the window (or the message, when it was closed) says of it.
 */

const file = (name: string): File => ({ name }) as File;
const fileEntry = (name: string): DroppedEntry => ({ isDirectory: false, name, file: (done) => done(file(name)) });
/** A folder that hands its entries out `atATime`, as Chrome does with a hundred. */
const folderEntry = (name: string, inside: DroppedEntry[], atATime = 2): DroppedEntry => ({
  isDirectory: true,
  name,
  createReader: () => {
    let read = 0;
    return {
      readEntries: (done) => {
        done(inside.slice(read, read + atATime));
        read += atATime;
      },
    };
  },
});
const dropOf = (...entries: Array<DroppedEntry | null>): DropLike => ({
  files: entries.map((entry) => file(entry?.name ?? "?")),
  items: entries.map((entry) => ({ kind: "file", webkitGetAsEntry: () => entry })),
});

describe("readDrop", () => {
  it("reads a folder to its end, with where each file is in it", async () => {
    const drop = dropOf(folderEntry("Launch email", [fileEntry("SKILL.md"), fileEntry("a.md"), folderEntry("parts", [fileEntry("b.md"), fileEntry("c.md"), fileEntry("d.md")]), fileEntry("z.md")]));
    expect((await readDrop(drop)).map((each) => each.path)).toEqual(["Launch email/SKILL.md", "Launch email/a.md", "Launch email/parts/b.md", "Launch email/parts/c.md", "Launch email/parts/d.md", "Launch email/z.md"]);
  });

  it("never opens what a computer, git or a package manager left there", async () => {
    const closed: DroppedEntry = { isDirectory: true, name: "node_modules", createReader: () => expect.unreachable("it was opened") };
    const drop = dropOf(folderEntry("Launch email", [fileEntry("SKILL.md"), closed, { ...closed, name: ".git" }, fileEntry(".DS_Store")]));
    expect((await readDrop(drop)).map((each) => each.path)).toEqual(["Launch email/SKILL.md"]);
  });

  it("takes files as they are where the browser has no folders to give", async () => {
    expect((await readDrop({ files: [file("skill.zip")] })).map((each) => each.path)).toEqual(["skill.zip"]);
    expect((await readDrop({ ...dropOf(null), files: [file("skill.zip")] })).map((each) => each.path)).toEqual(["skill.zip"]);
  });

  it("looks at the drop before it waits for anything, since the browser forgets it right after", async () => {
    let gone = false;
    const drop: DropLike = { files: [], items: [folderEntry("One", [fileEntry("SKILL.md")]), folderEntry("Two", [fileEntry("SKILL.md")])].map((entry) => ({ kind: "file", webkitGetAsEntry: () => (gone ? null : entry) })) };
    const reading = readDrop(drop);
    gone = true;
    expect(await reading).toHaveLength(2);
  });

  it("stops with words in a folder that can't be a skill", async () => {
    const endless = folderEntry("Pictures", Array.from({ length: 6000 }, (_, index) => fileEntry(`${index}.png`)), 100);
    await expect(readDrop(dropOf(endless))).rejects.toThrow("There are too many files in that folder.");
  });
});

describe("waitForImport", () => {
  const running = { status: "running", skills: [], errors: [] } as unknown as SkillImport;
  const done = { ...running, status: "done" } as SkillImport;
  const now = async () => {};

  it("answers with the import once it has ended, also with one that failed", async () => {
    const answers = [running, running, done];
    expect(await waitForImport(async () => answers.shift()!, now)).toBe(done);
    const failed = { ...running, status: "failed", errors: ["Not a zip"] } as SkillImport;
    expect(await waitForImport(async () => failed, now)).toBe(failed);
  });

  it("waits longer than a minute for a large one, and never takes one that still runs as done", async () => {
    let reads = 0;
    expect(await waitForImport(async () => (++reads === 100 ? done : running), now)).toBe(done);
    const waits: number[] = [];
    expect(
      await waitForImport(
        async () => running,
        async (ms) => void waits.push(ms),
      ),
    ).toBeNull();
    expect(waits[0]).toBe(1000);
    expect(waits.at(-1)).toBe(3000);
    expect(waits.reduce((sum, ms) => sum + ms, 0) / 60_000).toBeGreaterThan(9);
  });

  it("gets over a moment without a network, and gives up when it stays away", async () => {
    let reads = 0;
    const away = async () => {
      if (++reads % 5 !== 0) throw new Error("away");
      return reads > 12 ? done : running;
    };
    expect(await waitForImport(away, now)).toBe(done);
    await expect(waitForImport(async () => Promise.reject(new Error("away")), now)).rejects.toThrow("away");
  });
});

describe("what an import says when it ended", () => {
  const skills = (...states: string[]) => ({ skills: states.map((state, index) => ({ id: `${index}`, state }) as unknown as Skill) });
  const place = (over: Partial<SkillPlace>): SkillPlace => ({ key: "team:s", label: "Sales › Skills", hint: "", target: { scope: "team", teamId: "s" }, team: { id: "s", name: "Sales" } as Team, ...over });

  it("says how many came in, and where", () => {
    expect(importedLine(skills("on"), place({}))).toBe("Added 1 skill to Sales");
    expect(importedLine(skills("on", "on"), place({ target: { scope: "personal" }, team: null }))).toBe("Added 2 skills to your Private");
    expect(importedLine(skills("on", "on"), place({ target: { scope: "workspace" }, team: null }))).toBe("Added 2 skills for everyone");
  });

  it("never says that agents have what the check holds back", () => {
    expect(checkedLine(skills("on"))).toBe("Agents can use it now.");
    expect(checkedLine(skills("on", "on"))).toBe("Agents can use them now.");
    expect(checkedLine(skills("held"))).toBe("The check found something. Agents get it once someone has looked at it and turned it on.");
    expect(checkedLine(skills("held", "on", "on"))).toBe("The check found something in 1 of them. Agents get that one once someone has looked at it and turned it on.");
    expect(checkedLine(skills("held", "held"))).toBe("The check found something in all of them. Agents get those once someone has looked at them and turned them on.");
  });
});
