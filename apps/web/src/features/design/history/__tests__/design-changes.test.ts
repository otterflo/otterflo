import { parseArtboard } from "@otterflo/design";
import { describe, expect, it } from "vitest";
import { changeEntries, type FilesEntry } from "@/features/changes/change-entries";
import { joinPages } from "@/features/changes/history-answer";
import { alex, FakeLog, riley, runOf } from "@/features/changes/__tests__/fake-log";
import {
  artboardNameOf,
  changedFiles,
  changeTitle,
  designFolders,
  diffArtboards,
  layersTitle,
  manifestWords,
  onlyChangedArtboard,
  pairLayout,
  type KnownArtboards,
} from "../design-changes";

/** A design with two artboards that were there before the log begins. */
const design = () =>
  new FakeLog()
    .hadFolder("invite", "Marketing", "Invite screen")
    .had("manifest", "invite", "design.json")
    .hadFolder("artboards", "invite")
    .hadFolder("assets", "invite")
    .had("fix", "artboards", "fix-it.html")
    .had("sent", "artboards", "invite-sent.html");

const KNOWN: KnownArtboards = new Map([
  ["fix", { id: "fix00001", name: "Fix it" }],
  ["sent", { id: "sent0001", name: "Invite sent" }],
]);

const entriesOf = (log: FakeLog) => changeEntries(joinPages(log.history()), { tree: log.tree(), me: alex.userId, timeZone: "UTC" }).flatMap(({ entries }) => entries) as FilesEntry[];
const filesOf = (log: FakeLog, known = KNOWN) => changedFiles(entriesOf(log)[0]!, known);
const titleOf = (log: FakeLog, known = KNOWN) => changeTitle(filesOf(log, known), { isNew: entriesOf(log)[0]!.happened === "made" });

describe("the folders of a design", () => {
  it("are its own and the ones in it, at most as many as one question takes", () => {
    expect(designFolders(design().tree(), "invite")).toEqual(["invite", "artboards", "assets"]);
    const log = design();
    for (let index = 0; index < 30; index += 1) log.hadFolder(`more-${index}`, "assets");
    const folders = designFolders(log.tree(), "invite");
    expect(folders).toHaveLength(20);
    expect(folders.slice(0, 3)).toEqual(["invite", "artboards", "assets"]);
  });
});

describe("the files of a change", () => {
  it("are artboards by their names now, in the design's order, and the rest after them", () => {
    const log = design().save(runOf("r1"), "sent").make(runOf("r1"), "logo", "assets", "logo.png").save(runOf("r1"), "manifest").save(runOf("r1"), "fix");
    expect(filesOf(log).map(({ kind, happened, name }) => [kind, happened, name])).toEqual([
      ["artboard", "changed", "Fix it"],
      ["artboard", "changed", "Invite sent"],
      ["file", "added", "logo.png"],
      ["manifest", "changed", "design.json"],
    ]);
  });

  it("have a deleted artboard too, by its file's name, with nothing to see", () => {
    const [file] = filesOf(design().remove(riley, "sent"), new Map([["fix", { id: "fix00001", name: "Fix it" }]]));
    expect(file).toMatchObject({ kind: "artboard", happened: "deleted", name: "Invite sent", artboard: null, changes: [] });
  });

  it("tell a new file from a changed one and a new name", () => {
    const made = design().make(riley, "phone", "artboards", "on-a-phone.html").later(1).save(riley, "phone");
    expect(filesOf(made)[0]).toMatchObject({ happened: "added", name: "On a phone", changes: [{ from: null, to: 2 }] });
    expect(filesOf(design().rename(riley, "sent", "sent.html"), new Map())[0]).toMatchObject({ happened: "renamed", name: "Sent" });
  });

  it("count a folder as one, not as a file", () => {
    expect(filesOf(design().remove(riley, "assets"))).toMatchObject([{ kind: "folder", happened: "deleted", name: "assets" }]);
  });
});

describe("what a change is called", () => {
  it("names one or two artboards, and counts more", () => {
    expect(titleOf(design().save(riley, "fix"))).toBe("Changed “Fix it”");
    expect(titleOf(design().save(runOf("r1"), "fix").save(runOf("r1"), "sent"))).toBe("Changed “Fix it” and “Invite sent”");
    const more = design();
    for (const name of ["one", "two", "three"]) more.make(runOf("r1"), name, "artboards", `${name}.html`);
    expect(titleOf(more)).toBe("Added 3 artboards");
    expect(titleOf(design().remove(riley, "fix"))).toBe("Deleted “Fix it”");
  });

  it("says how many of each when several things happened", () => {
    const log = design().make(runOf("r1"), "phone", "artboards", "on-a-phone.html").make(runOf("r1"), "wide", "artboards", "wide.html").save(runOf("r1"), "fix").remove(runOf("r1"), "sent").save(runOf("r1"), "manifest");
    expect(titleOf(log)).toBe("2 artboards added, 1 changed, 1 deleted");
  });

  it("is about the other files only when no artboard changed, and about the settings last", () => {
    expect(titleOf(design().make(riley, "logo", "assets", "logo.png").save(riley, "manifest"))).toBe("Added logo.png");
    expect(titleOf(design().save(riley, "manifest"))).toBe("Changed the design's settings");
    expect(titleOf(design().remove(riley, "assets"))).toBe("Deleted the folder assets");
  });

  it("says that the design was made, and with how many artboards", () => {
    const log = new FakeLog().hadFolder("post", "Marketing", "Post").make(riley, "manifest", "post", "design.json").makeFolder(riley, "artboards", "post").make(riley, "one", "artboards", "one.html");
    expect(titleOf(log, new Map())).toBe("Made the design, with 1 artboard");
    expect(titleOf(new FakeLog().hadFolder("post", "Marketing", "Post").make(riley, "manifest", "post", "design.json"))).toBe("Made the design");
  });

  it("calls a brand kit what it is", () => {
    expect(changeTitle([], { isNew: true, what: "brand kit" })).toBe("Made the brand kit");
    expect(changeTitle([], { isNew: false, what: "brand kit" })).toBe("Changed the brand kit");
  });
});

describe("an artboard's name, by its file", () => {
  it("reads as words, and never as an id", () => {
    expect(artboardNameOf("on-a-phone.html")).toBe("On a phone");
    expect(artboardNameOf("headline.html")).toBe("Headline");
    expect(artboardNameOf("k3f9x2ab.html")).toBe("Artboard");
    expect(artboardNameOf("-.html")).toBe("Artboard");
  });
});

const ROOT = "abcd1234";
const artboard = (inside: string, name = "Fix it") => parseArtboard(`<div data-oid="${ROOT}" data-artboard data-name="${name}" style="width: 360px; height: 720px;">${inside}</div>`, { id: ROOT });
const headline = (text: string) => `<h1 data-oid="aaaaaa" data-name="Headline">${text}</h1>`;
const note = (text: string) => `<p data-oid="bbbbbb">${text}</p>`;

describe("a change to one artboard", () => {
  const titleFor = (before: string, after: string, names: [string, string] = ["Fix it", "Fix it"]) => layersTitle(names[1], diffArtboards(artboard(before, names[0]), artboard(after, names[1])), ROOT);

  it("names the layer that changed, came or went", () => {
    expect(titleFor(headline("Fix it"), headline("Fix the typo"))).toBe("Updated the headline in “Fix it”");
    expect(titleFor(headline("Fix it"), headline("Fix it") + note("One tap"))).toBe("Added “One tap” in “Fix it”");
    expect(titleFor(headline("Fix it") + note("One tap"), headline("Fix it"))).toBe("Removed “One tap” in “Fix it”");
    // A layer with the words the artboard is named after.
    expect(titleFor(headline("Fix"), headline("Fix") + note("Fix it"))).toBe("Added “Fix it”");
  });

  it("counts several, by what happened to them when that is the same", () => {
    expect(titleFor(headline("A") + note("B"), headline("C") + note("D"))).toBe("Updated 2 layers in “Fix it”");
    expect(titleFor(headline("A"), headline("C") + note("D"))).toBe("Changed 2 layers in “Fix it”");
  });

  it("says a new name, and nothing more exact for the artboard itself", () => {
    expect(titleFor(headline("A"), headline("A"), ["Fix it", "Fix the typo"])).toBe("Renamed “Fix it” to “Fix the typo”");
    const [narrow, wide] = [360, 390].map((width) => parseArtboard(`<div data-oid="${ROOT}" data-artboard data-name="Fix it" style="width: ${width}px; height: 720px;"></div>`, { id: ROOT }));
    expect(layersTitle("Fix it", diffArtboards(narrow!, wide!), ROOT)).toBeNull();
    expect(titleFor(headline("A"), headline("A"))).toBeNull();
  });

  it("is only looked into when nothing else changed", () => {
    expect(onlyChangedArtboard(filesOf(design().save(riley, "fix").save(riley, "manifest")))).toMatchObject({ nodeId: "fix", from: 1, to: 2 });
    expect(onlyChangedArtboard(filesOf(design().save(runOf("r1"), "fix").save(runOf("r1"), "sent")))).toBeNull();
    expect(onlyChangedArtboard(filesOf(design().make(riley, "phone", "artboards", "on-a-phone.html")))).toBeNull();
    // Someone else saved in between: two pieces, which no one title fits.
    expect(onlyChangedArtboard(changedFiles(entriesOf(design().save(runOf("r1"), "fix").save(riley, "fix").save(runOf("r1"), "fix"))[0]!, KNOWN))).toBeNull();
  });
});

describe("a change to design.json alone", () => {
  it("says what of it changed, when that is something people see", () => {
    expect(manifestWords({ order: ["a", "b"] }, { order: ["b", "a"] })).toBe("Changed the order of the artboards");
    expect(manifestWords({ order: ["a"] }, { order: ["a"], brandKit: "/Marketing/brand" })).toBe("Changed the brand kit");
    expect(manifestWords({ order: ["a"], brandKit: null }, { order: ["a", "b"] })).toBeNull();
  });
});

describe("an artboard before and after", () => {
  it("stands side by side at one size that fits, never larger than it is", () => {
    expect(pairLayout({ width: 360, height: 720 }, 652)).toEqual({ scale: 314 / 360, stacked: false });
    expect(pairLayout({ width: 200, height: 100 }, 652)).toEqual({ scale: 1, stacked: false });
    // As high as what is in it: often a long page.
    expect(pairLayout({ width: 1200, height: null }, 652)).toEqual({ scale: 314 / 1200, stacked: false });
  });

  it("stands one over the other when it is wide and would be too small to read", () => {
    expect(pairLayout({ width: 1200, height: 627 }, 652)).toEqual({ scale: 652 / 1200, stacked: true });
    expect(pairLayout({ width: 500, height: 300 }, 1032)).toEqual({ scale: 1, stacked: false });
  });
});
