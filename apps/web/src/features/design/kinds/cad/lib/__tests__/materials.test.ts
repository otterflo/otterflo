import { massGrams, type CadPart } from "@otterflo/cad";
import { describe, expect, it } from "vitest";
import { estimatedMass, formatMass, manifestText, partVolumes, readManifest, selectionMaterial, withMaterial } from "../materials";

/** A closed axis-aligned box as a part's mesh: 12 triangles, outward. */
function cube(name: string, size: [number, number, number], at: [number, number, number] = [0, 0, 0]): CadPart {
  const [sx, sy, sz] = size;
  const [ox, oy, oz] = at;
  const positions = new Float32Array([
    0, 0, 0, sx, 0, 0, sx, sy, 0, 0, sy, 0, 0, 0, sz, sx, 0, sz, sx, sy, sz, 0, sy, sz,
  ]);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i]! += ox;
    positions[i + 1]! += oy;
    positions[i + 2]! += oz;
  }
  // prettier-ignore
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  return { name, color: "#8C9BB0", mesh: { positions, indices } };
}

describe("materials in design.json", () => {
  it("sets the selected parts' material and keeps every other key", () => {
    const manifest = { kind: "cad", units: "mm", material: "pla", materials: { "Enclosure/Base": "petg" } };
    const next = withMaterial(manifest, ["Enclosure/Lid"], "abs");
    expect(next).toEqual({ kind: "cad", units: "mm", material: "pla", materials: { "Enclosure/Base": "petg", "Enclosure/Lid": "abs" } });
    // The input is left alone.
    expect(manifest.materials).toEqual({ "Enclosure/Base": "petg" });
  });

  it("sets the default with nothing selected", () => {
    expect(withMaterial({ kind: "cad", units: "mm" }, [], "aluminum-6061")).toEqual({ kind: "cad", units: "mm", material: "aluminum-6061" });
  });

  it("writes design.json as two-space JSON with a newline, merged onto the file's newest text", () => {
    const onDisk = '{ "kind": "cad", "units": "mm", "note": "added by Sam Taylor" }';
    const merged = withMaterial(readManifest(onDisk, { kind: "cad" }), ["Lid"], "nylon");
    expect(manifestText(merged)).toBe(`${JSON.stringify({ kind: "cad", units: "mm", note: "added by Sam Taylor", materials: { Lid: "nylon" } }, null, 2)}\n`);
    expect(readManifest("{ broken", { kind: "cad" })).toEqual({ kind: "cad" });
  });

  it("shows the selection's shared material, or none when they differ", () => {
    const manifest = { material: "petg", materials: { Lid: "abs" } };
    expect(selectionMaterial(manifest, [])).toBe("petg");
    expect(selectionMaterial(manifest, ["Base"])).toBe("petg");
    expect(selectionMaterial(manifest, ["Lid"])).toBe("abs");
    expect(selectionMaterial(manifest, ["Base", "Lid"])).toBeNull();
    expect(selectionMaterial({}, [])).toBe("pla");
  });
});

describe("estimated mass", () => {
  const parts = [cube("Base", [10, 10, 10]), cube("Lid", [20, 10, 5], [0, 0, 12])];
  const volumes = partVolumes(parts);

  it("measures each part's volume from its mesh", () => {
    expect(volumes.get("Base")).toBeCloseTo(1000);
    expect(volumes.get("Lid")).toBeCloseTo(1000);
  });

  it("weighs each part in its own material, the default for the rest", () => {
    const manifest = { material: "pla", materials: { Lid: "aluminum-6061" } };
    expect(estimatedMass(manifest, volumes, ["Base"])).toBeCloseTo(massGrams(1000, "pla"));
    expect(estimatedMass(manifest, volumes, ["Lid"])).toBeCloseTo(2.7);
    expect(estimatedMass(manifest, volumes, [])).toBeCloseTo(1.24 + 2.7);
  });

  it("reads grams and kilograms", () => {
    expect(formatMass(38.42)).toBe("38.4 g");
    expect(formatMass(412.4)).toBe("412 g");
    expect(formatMass(1240)).toBe("1.24 kg");
  });
});
