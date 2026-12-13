import { hexToRgb, srgbToLinear } from "../color.js";
import type { CadPart } from "../types.js";

/*
 * GLB (binary glTF 2.0): one mesh per part with its own material in the part's color. glTF is
 * meters with Y up, so the root node turns the model's Z-up millimeters into that: viewers,
 * slides and AR see it the right way up and the right size.
 */

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const FLOAT = 5126;
const UNSIGNED_INT = 5125;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

export function toGlb(parts: CadPart[], title = "Model"): Uint8Array {
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const meshes: object[] = [];
  const materials: object[] = [];
  const nodes: object[] = [];
  const chunks: Uint8Array[] = [];
  let offset = 0;

  parts.forEach((part, i) => {
    const { positions, indices } = part.mesh;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < positions.length; v += 3) {
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a]!, positions[v + a]!);
        max[a] = Math.max(max[a]!, positions[v + a]!);
      }
    }
    const positionBytes = new Uint8Array(positions.buffer.slice(positions.byteOffset, positions.byteOffset + positions.byteLength));
    const indexBytes = new Uint8Array(indices.buffer.slice(indices.byteOffset, indices.byteOffset + indices.byteLength));
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: positionBytes.length, target: ARRAY_BUFFER });
    chunks.push(positionBytes);
    offset += positionBytes.length;
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: indexBytes.length, target: ELEMENT_ARRAY_BUFFER });
    chunks.push(indexBytes);
    offset += indexBytes.length;
    const vertexCount = positions.length / 3;
    accessors.push({ bufferView: i * 2, componentType: FLOAT, count: vertexCount, type: "VEC3", min: vertexCount ? min : [0, 0, 0], max: vertexCount ? max : [0, 0, 0] });
    accessors.push({ bufferView: i * 2 + 1, componentType: UNSIGNED_INT, count: indices.length, type: "SCALAR" });
    const [r, g, b] = hexToRgb(part.color);
    materials.push({
      name: part.name,
      pbrMetallicRoughness: { baseColorFactor: [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), 1], metallicFactor: 0, roughnessFactor: 0.65 },
    });
    meshes.push({ name: part.name, primitives: [{ attributes: { POSITION: i * 2 }, indices: i * 2 + 1, material: i, mode: 4 }] });
    nodes.push({ name: part.name, mesh: i });
  });

  const half = Math.SQRT1_2;
  const root = { name: title, rotation: [-half, 0, 0, half], scale: [0.001, 0.001, 0.001], children: parts.map((_, i) => i + 1) };
  const gltf = {
    asset: { version: "2.0", generator: "Otterflo" },
    scene: 0,
    scenes: [{ name: title, nodes: [0] }],
    nodes: [root, ...nodes],
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: offset }],
  };

  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const binLength = Math.ceil(offset / 4) * 4;
  const total = 12 + 8 + jsonLength + 8 + binLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(json, 20);
  out.fill(0x20, 20 + json.length, 20 + jsonLength);
  const bin = 20 + jsonLength;
  view.setUint32(bin, binLength, true);
  view.setUint32(bin + 4, CHUNK_BIN, true);
  let at = bin + 8;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** The JSON and binary chunks of a GLB file, checked (for tests and checks). */
export function readGlb(bytes: Uint8Array): { json: Record<string, unknown>; bin: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error("Not a GLB file.");
  if (view.getUint32(4, true) !== 2) throw new Error("Not glTF 2.0.");
  if (view.getUint32(8, true) !== bytes.length) throw new Error("Wrong GLB length.");
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== CHUNK_JSON) throw new Error("The first chunk isn't JSON.");
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as Record<string, unknown>;
  const bin = 20 + jsonLength;
  const binLength = view.getUint32(bin, true);
  if (view.getUint32(bin + 4, true) !== CHUNK_BIN) throw new Error("The second chunk isn't binary.");
  return { json, bin: bytes.subarray(bin + 8, bin + 8 + binLength) };
}
