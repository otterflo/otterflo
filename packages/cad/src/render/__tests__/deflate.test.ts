import { inflateSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { zlibCompress, zlibCompressSync } from "../deflate.js";

/** Repeatable noise, so a failure can be run again. */
function noise(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length);
  let s = seed >>> 0;
  for (let i = 0; i < length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = s >>> 24;
  }
  return out;
}

const text = new TextEncoder().encode("A box with a snug lid, screw bosses and vent slots, made for printing. ".repeat(40));

/** What a picture's rows look like: long runs of nothing, flat colors, soft edges. */
function pictureLike(): Uint8Array {
  const out = new Uint8Array(200_000);
  for (let i = 0; i < out.length; i++) {
    const row = Math.floor(i / 2561);
    out[i] = row % 7 === 0 ? 0 : i % 4 === 3 ? 255 : (row * 3 + (i % 4) * 40) & 0xff;
  }
  return out;
}

const cases: [string, Uint8Array][] = [
  ["nothing", new Uint8Array(0)],
  ["one byte", new Uint8Array([7])],
  ["two bytes", new Uint8Array([7, 9])],
  ["text that repeats", text],
  ["noise", noise(70_000)],
  ["a long run of zeros", new Uint8Array(300_000)],
  ["a run past the window", new Uint8Array([...noise(40_000, 3), ...noise(40_000, 3), ...noise(1000, 4)])],
  ["a picture's rows", pictureLike()],
];

describe("our own zlib compression", () => {
  it.each(cases)("inflates back to the same bytes: %s", (_name, data) => {
    const compressed = zlibCompressSync(data);
    expect(compressed[0]).toBe(0x78);
    expect(((compressed[0]! << 8) | compressed[1]!) % 31).toBe(0);
    expect(new Uint8Array(inflateSync(compressed))).toEqual(data);
  });

  it("compresses what repeats", () => {
    expect(zlibCompressSync(new Uint8Array(300_000)).length).toBeLessThan(3000);
    expect(zlibCompressSync(text).length).toBeLessThan(text.length / 10);
    // Noise can't shrink; it may grow by at most an eighth.
    expect(zlibCompressSync(noise(70_000)).length).toBeLessThanOrEqual(Math.ceil((70_000 * 9) / 8) + 16);
  });
});

describe("zlibCompress", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the platform's CompressionStream", async () => {
    expect(typeof globalThis.CompressionStream).toBe("function");
    for (const [, data] of cases) expect(new Uint8Array(inflateSync(await zlibCompress(data)))).toEqual(data);
  });

  it("falls back to ours where there is no CompressionStream", async () => {
    vi.stubGlobal("CompressionStream", undefined);
    const data = pictureLike();
    const compressed = await zlibCompress(data);
    expect(compressed).toEqual(zlibCompressSync(data));
    expect(new Uint8Array(inflateSync(compressed))).toEqual(data);
  });

  it("falls back to ours when the stream fails", async () => {
    vi.stubGlobal(
      "CompressionStream",
      class {
        constructor() {
          throw new TypeError("Unsupported compression format");
        }
      },
    );
    expect(new Uint8Array(inflateSync(await zlibCompress(text)))).toEqual(text);
  });
});
