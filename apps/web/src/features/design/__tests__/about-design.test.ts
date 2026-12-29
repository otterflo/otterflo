import { parseArtboard } from "@otterflo/design";
import { describe, expect, it } from "vitest";
import { aboutInput } from "@/features/chats/box-about";
import { aboutChange, aboutDesign, aboutKindParts, aboutPicked, askForDesign, MAX_PICKED } from "../about-design";
import type { ChangedFile } from "../history/design-changes";

/*
 * What a message beside an open design is about: the layers and artboards picked, by the ids an
 * agent's design tools take, and what the empty message box says meanwhile.
 */

const layers = Array.from({ length: 12 }, (_, index) => `<div data-oid="item${String(index).padStart(2, "0")}" data-name="Item ${index + 1}"></div>`).join("");
const artboards = [
  { id: "k3v9x2ab", tree: parseArtboard(`<div data-artboard data-oid="k3v9x2ab" data-name="It bounced"><div data-oid="p4q8z1" data-name="Fix it">Fix it</div><p data-oid="p4q8z2">We couldn't reach them</p>${layers}</div>`) },
  { id: "m2n4b6cd", tree: parseArtboard(`<div data-artboard data-oid="m2n4b6cd"><p data-oid="p4q8z1">Another one</p></div>`) },
];
const TEAM = "4f0e2c1a-7b3d-4c5e-8f6a-9b0c1d2e3f4a";
/** A private root's id is a version-8 UUID. */
const PRIVATE = "4f0e2c1a-7b3d-8c5e-8f6a-9b0c1d2e3f4a";
const design = { id: "d-1", name: "Invite screen", rootId: TEAM };
const picked = (artboard: string | null, oids: string[], canEdit = true) => aboutPicked(design, { artboard, oids }, artboards, canEdit);

describe("what is picked in a design", () => {
  it("is a layer with its artboard, both by the ids the agent's tools take", () => {
    const about = picked("k3v9x2ab", ["p4q8z1"]);
    expect(about).toMatchObject({
      kind: "node",
      id: "d-1",
      label: "Fix it in Invite screen",
      placeholder: "Ask for a change",
      parts: [{ kind: "layer", id: "p4q8z1", label: "Fix it", in: { id: "k3v9x2ab", label: "It bounced" } }],
    });
    // All of it goes out: nothing is cut to the API's limits.
    expect(aboutInput(about, ["about"]).about).toEqual({ kind: "node", id: "d-1", parts: about!.parts });
  });

  it("is the artboard itself when that is picked, not a layer in it", () => {
    expect(picked("k3v9x2ab", ["k3v9x2ab"])).toMatchObject({ label: "It bounced in Invite screen", parts: [{ kind: "artboard", id: "k3v9x2ab", label: "It bounced" }] });
    // One without a name is called what its label on the canvas says.
    expect(picked("m2n4b6cd", ["m2n4b6cd"])?.parts).toEqual([{ kind: "artboard", id: "m2n4b6cd", label: "Artboard" }]);
  });

  it("is the layer in the picked artboard, when another artboard has one with the same id", () => {
    expect(picked("m2n4b6cd", ["p4q8z1"])?.parts).toEqual([{ kind: "layer", id: "p4q8z1", label: "Another one", in: { id: "m2n4b6cd", label: "Artboard" } }]);
  });

  it("has one part for each layer, up to ten; with more it is the design's again", () => {
    const three = picked("k3v9x2ab", ["p4q8z1", "p4q8z2", "item00"]);
    expect(three?.label).toBe("3 layers in Invite screen");
    expect(three?.placeholder).toBe("Ask for a change to all three");
    expect(three?.parts?.map((part) => part.id)).toEqual(["p4q8z1", "p4q8z2", "item00"]);
    const items = Array.from({ length: 12 }, (_, index) => `item${String(index).padStart(2, "0")}`);
    expect(picked("k3v9x2ab", items.slice(0, MAX_PICKED))?.parts).toHaveLength(10);
    expect(picked("k3v9x2ab", items.slice(0, MAX_PICKED + 1))).toBeNull();
  });

  it("is nothing with nothing picked, or when what was picked is gone", () => {
    expect(picked(null, [])).toBeNull();
    expect(picked("k3v9x2ab", [])).toBeNull();
    expect(picked("k3v9x2ab", ["gone01"])).toBeNull();
    expect(picked("gone5678", ["p4q8z1"])).toBeNull();
    // A layer that went away leaves the others.
    expect(picked("k3v9x2ab", ["gone01", "p4q8z1"])).toMatchObject({ label: "Fix it in Invite screen" });
  });
});

describe("a change picked in the design's history", () => {
  const file = (name: string, over: Partial<ChangedFile> = {}): ChangedFile => ({ nodeId: `n-${name}`, path: `artboards/${name}.html`, kind: "artboard", happened: "changed", name, artboard: null, changes: [], ...over });
  const pictured = (from: string | null, to: string | null) => ({ id: 1, type: "node.updated", at: "2026-12-26T09:00:00.000Z", from, to }) as never;

  it("names the change, when it was and which versions of which artboards are meant", () => {
    const about = aboutChange(design, {
      title: "Changed 2 artboards",
      when: "Friday, 6:36 PM",
      files: [
        file("Fix it", { artboard: "k3v9x2ab", changes: [pictured("v-1", "v-2")] }),
        file("logo.png", { kind: "file" }),
        file("It bounced", { happened: "deleted", changes: [pictured("v-3", null)] }),
      ],
    });
    expect(about).toMatchObject({ kind: "node", id: "d-1", label: "Changed 2 artboards", placeholder: "Ask about this change" });
    expect(about.parts).toEqual([
      { kind: "change", label: "Changed 2 artboards", place: "Friday, 6:36 PM" },
      { kind: "artboard", label: "Fix it", id: "k3v9x2ab", fromVersion: "v-1", version: "v-2" },
      // An artboard that is gone has no id to be found by, only its name.
      { kind: "artboard", label: "It bounced", fromVersion: "v-3" },
    ]);
  });

  it("goes out within what a message takes, however many artboards it touched", () => {
    const files = Array.from({ length: 14 }, (_, index) => file(`Screen ${index + 1}`));
    const about = aboutChange(design, { title: "Changed 14 artboards", when: "Today, 9:04 AM", files });
    expect(about.parts).toHaveLength(MAX_PICKED);
    expect(about.parts?.[0]).toMatchObject({ kind: "change" });
  });
});

describe("what the empty message box says", () => {
  it("counts the artboards", () => {
    expect([0, 1, 2, 3, 4, 10, 11, 12].map((count) => askForDesign(count, true))).toEqual([
      "Ask for a change",
      "Ask for a change",
      "Ask for a change to both",
      "Ask for a change to all three",
      "Ask for a change to all four",
      "Ask for a change to all ten",
      "Ask for a change to all 11",
      "Ask for a change to all 12",
    ]);
  });

  it("asks for no change from someone who can only read it: their agent can't make one", () => {
    expect(askForDesign(4, false)).toBe("Ask about this design");
    expect(picked("k3v9x2ab", ["p4q8z1"], false)?.placeholder).toBe("Ask about this layer");
    expect(picked("k3v9x2ab", ["k3v9x2ab"], false)?.placeholder).toBe("Ask about this artboard");
    expect(picked("k3v9x2ab", ["p4q8z1", "p4q8z2"], false)?.placeholder).toBe("Ask about these layers");
  });

  it("asks for no change in Private either: agents only read there, also when the person can change it", () => {
    const mine = { ...design, rootId: PRIVATE };
    expect(aboutDesign(design, 4, true).placeholder).toBe("Ask for a change to all four");
    expect(aboutDesign(mine, 4, true).placeholder).toBe("Ask about this design");
    expect(aboutPicked(mine, { artboard: "k3v9x2ab", oids: ["p4q8z1"] }, artboards, true)?.placeholder).toBe("Ask about this layer");
    expect(aboutPicked(mine, { artboard: "k3v9x2ab", oids: ["p4q8z1", "p4q8z2"] }, artboards, true)?.placeholder).toBe("Ask about these layers");
  });
});

describe("what is picked in a CAD model or a circuit board", () => {
  const lid = { kind: "body", id: "Enclosure/Lid", label: "Enclosure/Lid" };
  const base = { kind: "body", id: "Enclosure/Base", label: "Enclosure/Base" };

  it("goes with a message, named with its design", () => {
    expect(aboutKindParts(design, [lid], true)).toMatchObject({ kind: "node", id: "d-1", label: "Enclosure/Lid in Invite screen", parts: [lid] });
    expect(aboutKindParts(design, [lid, base], true)).toMatchObject({ label: "2 bodies in Invite screen", parts: [lid, base] });
  });

  it("is nothing when nothing is picked, or more than a message can carry", () => {
    expect(aboutKindParts(design, [], true)).toBeNull();
    expect(aboutKindParts(design, Array.from({ length: MAX_PICKED + 1 }, () => lid), true)).toBeNull();
  });

  it("asks for no change where agents only read", () => {
    const mine = { ...design, rootId: PRIVATE };
    expect(aboutKindParts(mine, [lid], true)?.placeholder).toBe("Ask about this body");
    expect(aboutKindParts(design, [lid], false)?.placeholder).toBe("Ask about this body");
    expect(aboutKindParts(design, [lid], true)?.placeholder).toBe("Ask for a change");
  });
});
