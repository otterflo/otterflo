import { describe, expect, it } from "vitest";
import { transferablesIn } from "../transfer";

describe("transferablesIn", () => {
  it("finds the buffers behind typed arrays in a result, once each", () => {
    const positions = new Float32Array(9);
    const indices = new Uint32Array(3);
    const shared = new Float32Array(positions.buffer, 0, 3);
    const raw = new ArrayBuffer(4);
    const result = { ok: true, parts: [{ mesh: { positions, indices } }, { mesh: { positions: shared } }], files: new Map([["a.stl", raw]]) };
    expect(transferablesIn(result)).toEqual([positions.buffer, indices.buffer, raw]);
  });

  it("leaves out shared and empty buffers, and objects that aren't plain", () => {
    class Box {
      bytes = new Uint8Array(4);
    }
    const sharedBuffer = typeof SharedArrayBuffer === "function" ? new Uint8Array(new SharedArrayBuffer(4)) : new Uint8Array(0);
    expect(transferablesIn({ sharedBuffer, empty: new Uint8Array(0), box: new Box() })).toEqual([]);
  });

  it("survives cycles", () => {
    const node: Record<string, unknown> = { bytes: new Uint8Array(2) };
    node.self = node;
    expect(transferablesIn(node)).toHaveLength(1);
  });
});
