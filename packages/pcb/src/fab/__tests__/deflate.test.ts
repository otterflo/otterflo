import { crc32 as zlibCrc32, inflateRawSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { adler32, crc32, deflateRaw, zlibDeflate } from "../deflate.js";
import { zip } from "../zip.js";
import { unzip } from "./gerber-reader.js";

/** A repeatable pseudo-random generator, so failures reproduce. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const samples: [string, Uint8Array][] = (() => {
  const rnd = random(7);
  const noise = new Uint8Array(70_000).map(() => Math.floor(rnd() * 256));
  const runs = new Uint8Array(100_000);
  for (let i = 0; i < runs.length; i++) runs[i] = Math.floor(i / 997) % 3;
  const gerberish = new TextEncoder().encode(Array.from({ length: 4000 }, (_, i) => `X${1000000 + i * 1270}Y${2500000 - (i % 17) * 650}D01*\n`).join(""));
  const smallAlphabet = new Uint8Array(50_000).map(() => 65 + Math.floor(rnd() * 4));
  return [
    ["empty", new Uint8Array(0)],
    ["one byte", new Uint8Array([42])],
    ["two bytes", new Uint8Array([1, 2])],
    ["noise", noise],
    ["long runs", runs],
    ["Gerber-like text", gerberish],
    ["four letters", smallAlphabet],
    ["one byte repeated", new Uint8Array(300_000).fill(7)],
  ];
})();

describe("deflate", () => {
  for (const [name, data] of samples) {
    it(`round-trips ${name} through zlib's inflate`, () => {
      const raw = deflateRaw(data);
      expect(Buffer.from(inflateRawSync(raw)).equals(Buffer.from(data))).toBe(true);
      expect(Buffer.from(inflateSync(zlibDeflate(data))).equals(Buffer.from(data))).toBe(true);
    });
  }

  it("compresses repetitive data well", () => {
    const text = samples.find(([n]) => n === "Gerber-like text")![1];
    expect(deflateRaw(text).length).toBeLessThan(text.length / 3);
    expect(deflateRaw(new Uint8Array(300_000)).length).toBeLessThan(3000);
  });

  it("computes CRC-32 and Adler-32 as zlib does", () => {
    for (const [, data] of samples) expect(crc32(data)).toBe(zlibCrc32(data));
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(adler32(new TextEncoder().encode("Wikipedia"))).toBe(0x11e60398);
  });
});

describe("zip", () => {
  it("stores what doesn't shrink and deflates the rest, every entry readable", () => {
    const files: Record<string, Uint8Array> = Object.fromEntries(samples.map(([name, data]) => [`${name.replace(/ /g, "-")}.bin`, data]));
    const bytes = zip(files);
    const back = unzip(bytes);
    expect(Object.keys(back)).toEqual(Object.keys(files));
    for (const [name, data] of Object.entries(files)) expect(Buffer.from(back[name]!).equals(Buffer.from(data))).toBe(true);
    // Noise is stored (method 0), runs are deflated (method 8).
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const methods: Record<string, number> = {};
    let p = 0;
    while (view.getUint32(p, true) === 0x04034b50) {
      const nameLen = view.getUint16(p + 26, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 30, p + 30 + nameLen));
      methods[name] = view.getUint16(p + 8, true);
      p += 30 + nameLen + view.getUint32(p + 18, true);
    }
    expect(methods["noise.bin"]).toBe(0);
    expect(methods["long-runs.bin"]).toBe(8);
  });

  it("marks non-ASCII names as UTF-8", () => {
    const bytes = zip({ "Café board.txt": new TextEncoder().encode("hello") });
    expect(new DataView(bytes.buffer).getUint16(6, true) & 0x0800).toBe(0x0800);
    expect(Object.keys(unzip(bytes))).toEqual(["Café board.txt"]);
  });
});
