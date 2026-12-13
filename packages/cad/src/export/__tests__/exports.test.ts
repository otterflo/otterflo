import { describe, expect, it } from "vitest";
import { evaluate } from "../../runtime.js";
import type { CadPart } from "../../types.js";
import { crc32 } from "../crc32.js";
import { readGlb, toGlb } from "../glb.js";
import { toStl } from "../stl.js";
import { to3mf } from "../threemf.js";
import { unzipStore, zipStore } from "../zip.js";

async function twoParts(): Promise<CadPart[]> {
  const result = await evaluate({
    files: {
      "model.js": `export default function model({ cad }) {
  return [
    { name: "Base & plate", solid: cad.box({ size: [20, 10, 4] }), color: "#8C9BB0" },
    { name: "Peg", solid: cad.cylinder({ diameter: 4, height: 8 }).translate(0, 0, 4), color: "#D29A86" },
  ];
}
`,
    },
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.parts;
}

const triangles = (parts: CadPart[]) => parts.reduce((n, p) => n + p.mesh.indices.length / 3, 0);

describe("STL", () => {
  it("writes binary STL with every part's triangles", async () => {
    const parts = await twoParts();
    const bytes = toStl(parts, "Test");
    const view = new DataView(bytes.buffer);
    const count = view.getUint32(80, true);
    expect(count).toBe(triangles(parts));
    expect(bytes.length).toBe(84 + count * 50);
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).not.toBe("solid");
    // The first triangle's normal is a unit vector, and its corners are inside the model's box.
    const n = [view.getFloat32(84, true), view.getFloat32(88, true), view.getFloat32(92, true)];
    expect(Math.hypot(n[0]!, n[1]!, n[2]!)).toBeCloseTo(1, 5);
    for (let v = 0; v < 3; v++) {
      const z = view.getFloat32(84 + 12 + v * 12 + 8, true);
      expect(z).toBeGreaterThanOrEqual(-1e-4);
      expect(z).toBeLessThanOrEqual(12 + 1e-4);
    }
  });
});

describe("3MF", () => {
  it("is a zip with the package parts and one object per part", async () => {
    const parts = await twoParts();
    const entries = unzipStore(to3mf(parts, "Test <model>"));
    expect([...entries.keys()]).toEqual(["[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"]);
    const xml = new TextDecoder().decode(entries.get("3D/3dmodel.model"));
    expect(xml).toContain('unit="millimeter"');
    expect(xml).toContain("<metadata name=\"Title\">Test &lt;model&gt;</metadata>");
    expect(xml.match(/<object /g)).toHaveLength(2);
    expect(xml).toContain('name="Base &amp; plate"');
    expect(xml).toContain('displaycolor="#D29A86FF"');
    expect(xml.match(/<triangle /g)).toHaveLength(triangles(parts));
    expect(xml.match(/<vertex /g)).toHaveLength(parts.reduce((n, p) => n + p.mesh.positions.length / 3, 0));
    expect(xml.match(/<item /g)).toHaveLength(2);
    expect(new TextDecoder().decode(entries.get("_rels/.rels"))).toContain('Target="/3D/3dmodel.model"');
  });
});

describe("GLB", () => {
  it("has a glTF 2.0 header, one mesh per part with its color, and Y up in meters", async () => {
    const parts = await twoParts();
    const bytes = toGlb(parts, "Test");
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(0, true)).toBe(0x46546c67);
    expect(view.getUint32(4, true)).toBe(2);
    expect(view.getUint32(8, true)).toBe(bytes.length);
    expect(bytes.length % 4).toBe(0);
    const { json, bin } = readGlb(bytes);
    const gltf = json as {
      meshes: { name: string }[];
      materials: { pbrMetallicRoughness: { baseColorFactor: number[] } }[];
      accessors: { count: number; type: string; min?: number[]; max?: number[] }[];
      nodes: { name: string; scale?: number[]; rotation?: number[]; children?: number[] }[];
      buffers: { byteLength: number }[];
    };
    expect(gltf.meshes.map((m) => m.name)).toEqual(["Base & plate", "Peg"]);
    expect(gltf.nodes[0]!.scale).toEqual([0.001, 0.001, 0.001]);
    expect(gltf.nodes[0]!.children).toEqual([1, 2]);
    expect(gltf.accessors[1]!.count).toBe(parts[0]!.mesh.indices.length);
    expect(gltf.accessors[0]!.max![2]).toBeCloseTo(4, 5);
    expect(gltf.materials[1]!.pbrMetallicRoughness.baseColorFactor[0]).toBeCloseTo(((0xd2 / 255 + 0.055) / 1.055) ** 2.4, 5);
    expect(bin.length).toBeGreaterThanOrEqual(gltf.buffers[0]!.byteLength);
  });
});

describe("zip", () => {
  it("round-trips entries with their checksums", () => {
    const data = new TextEncoder().encode("hello, zip");
    const zip = zipStore([{ name: "a/b.txt", data }]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(14, true)).toBe(crc32(data));
    expect(new TextDecoder().decode(unzipStore(zip).get("a/b.txt"))).toBe("hello, zip");
  });

  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
});
