import { describe, expect, it } from "vitest";
import { chainTo, deeperTarget, normalizeSelection, pickTarget, pickThrough } from "../hit-test";

/*
 *   art (artboard)
 *     copy
 *       headline
 *       cta
 *         label
 *     leaf
 */
const parents: Record<string, string | null> = { art: null, copy: "art", headline: "copy", cta: "copy", label: "cta", leaf: "art" };
const parentOf = (oid: string) => parents[oid] ?? null;

describe("which layer a click picks", () => {
  const onLabel = ["art", "copy", "cta", "label"];

  it("picks the artboard's child under the pointer first", () => {
    expect(pickTarget(onLabel, [], parentOf)).toBe("copy");
    expect(pickTarget(["art", "leaf"], [], parentOf)).toBe("leaf");
  });

  it("picks the artboard where nothing else is", () => {
    expect(pickTarget(["art"], [], parentOf)).toBe("art");
    expect(pickTarget([], [], parentOf)).toBeNull();
  });

  it("picks the deepest layer with ⌘", () => {
    expect(pickTarget(onLabel, [], parentOf, true)).toBe("label");
  });

  it("stays on the selected layer when clicking inside it", () => {
    expect(pickTarget(onLabel, ["cta"], parentOf)).toBe("cta");
  });

  it("stays at the selection's depth: a click picks among its siblings", () => {
    expect(pickTarget(onLabel, ["headline"], parentOf)).toBe("cta");
  });

  it("goes back to the top level outside the selection's frame", () => {
    expect(pickTarget(["art", "leaf"], ["headline"], parentOf)).toBe("leaf");
  });

  it("picks a layer of an artboard that is picked, and drags the artboard from there", () => {
    expect(pickTarget(onLabel, ["art"], parentOf)).toBe("art");
    expect(pickThrough(onLabel, ["art"], parentOf)).toBe("copy");
    expect(pickThrough(["art"], ["art"], parentOf)).toBe("art");
    // A picked layer keeps what is inside it.
    expect(pickThrough(onLabel, ["copy"], parentOf)).toBe("copy");
  });

  it("goes one level deeper on a double-click", () => {
    expect(deeperTarget(onLabel, ["copy"], parentOf)).toBe("cta");
    expect(deeperTarget(onLabel, ["cta"], parentOf)).toBe("label");
    expect(deeperTarget(onLabel, ["label"], parentOf)).toBe("label");
    expect(deeperTarget(onLabel, [], parentOf)).toBe("copy");
  });

  it("walks from a layer up to its artboard", () => {
    expect(chainTo("label", parentOf)).toEqual(["art", "copy", "cta", "label"]);
    expect(chainTo("art", parentOf)).toEqual(["art"]);
  });

  it("keeps the selection to layers that are there, without ones inside others", () => {
    const exists = (oid: string) => oid in parents;
    expect(normalizeSelection(["cta", "label", "gone", "cta"], parentOf, exists)).toEqual(["cta"]);
    expect(normalizeSelection(["headline", "leaf"], parentOf, exists)).toEqual(["headline", "leaf"]);
  });
});
