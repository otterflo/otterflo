import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OtterAppIcon } from "@otterflo/ui/components/otter-app-icon";
import { BAR_COLORS } from "@/lib/theme/browser-bar";

// The files browsers and systems read.
const [fs, zlib] = ["node:fs", "node:zlib"];
const { readFileSync } = (await import(/* @vite-ignore */ fs!)) as { readFileSync: (path: URL) => Uint8Array<ArrayBuffer> };
const { inflateSync } = (await import(/* @vite-ignore */ zlib!)) as { inflateSync: (packed: Uint8Array) => Uint8Array };
const root = new URL("../../../../", import.meta.url);
const bytes = (path: string) => readFileSync(new URL(path, root));
const read = (path: string) => new TextDecoder().decode(bytes(path));

/** What a drawing is made of: its box, its tile, and each shape with its color. */
const parts = (svg: string) => ({
  box: /viewBox="([^"]+)"/.exec(svg)![1]!.split(" ").map((part) => Math.round(Number(part) * 10) / 10),
  tile: [/<rect [^>]*fill="([^"]+)"/.exec(svg)![1], Number(/ rx="([^"]+)"/.exec(svg)![1])],
  shapes: [...svg.matchAll(/<path ([^>]*)>/g)].map(([, attributes]) => [/fill="([^"]+)"/.exec(attributes!)![1], / d="([^"]+)"/.exec(attributes!)![1]]),
});

describe("the app's icon", () => {
  it("is one drawing in the browser's tab, on a small tile in the app and in the desktop's small sizes", () => {
    expect(parts(read("apps/web/public/favicon.svg"))).toEqual(parts(renderToStaticMarkup(createElement(OtterAppIcon, { size: 32 }))));
  });

  it("is one drawing in the app and in the file every large size is made from", () => {
    expect(parts(read("docs/brand/otterflo-icon.svg"))).toEqual(parts(renderToStaticMarkup(createElement(OtterAppIcon, { size: 180 }))));
  });
});

/** The parts of a file that is a row of them, from `from`: the four letters that name one, and what it holds. */
function chunks(file: Uint8Array, from: number, read: (view: DataView, at: number) => { name: number; start: number; end: number; next: number }) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const found: { name: string; content: Uint8Array }[] = [];
  for (let at = from; at < file.length; ) {
    const { name, start, end, next } = read(view, at);
    found.push({ name: new TextDecoder().decode(file.subarray(name, name + 4)), content: file.subarray(start, end) });
    at = next;
  }
  return found;
}

/** A PNG's size, and how many of its first rows are clear. Those are all zeros, however they were packed. */
function clearEdge(png: Uint8Array) {
  const parts = chunks(png, 8, (view, at) => ({ name: at + 4, start: at + 8, end: at + 8 + view.getUint32(at), next: at + 12 + view.getUint32(at) }));
  const size = new DataView(png.buffer, png.byteOffset).getUint32(16);
  const rows = inflateSync(new Uint8Array(parts.filter(({ name }) => name === "IDAT").flatMap(({ content }) => [...content])));
  const row = rows.length / size;
  let clear = 0;
  while (rows.subarray(clear * row + 1, (clear + 1) * row).every((byte) => byte === 0)) clear++;
  return [size, clear];
}

describe("the desktop app's icons", () => {
  // A tile that fills its picture is a fifth larger than every other icon in the Dock.
  const edges = [[16, 1], [24, 2], [32, 3], [48, 4], [64, 6], [128, 12], [256, 25], [512, 50], [1024, 100]];
  const edgeOf = (size: number) => edges.find(([other]) => other === size)!;
  const icon = (name: string) => bytes(`apps/desktop/src-tauri/icons/${name}`);

  it("leave a tenth clear on every side", () => {
    expect(clearEdge(icon("32x32.png"))).toEqual(edgeOf(32));
    expect(clearEdge(icon("128x128.png"))).toEqual(edgeOf(128));
    expect(clearEdge(icon("128x128@2x.png"))).toEqual(edgeOf(256));
    expect(clearEdge(icon("icon.png"))).toEqual(edgeOf(512));
  });

  it("are all in the Mac's file", () => {
    const pictures = chunks(icon("icon.icns"), 8, (view, at) => ({ name: at, start: at + 8, end: at + view.getUint32(at + 4), next: at + view.getUint32(at + 4) }));
    expect(Object.fromEntries(pictures.map(({ name, content }) => [name, clearEdge(content)]))).toEqual({
      icp4: edgeOf(16), ic11: edgeOf(32), icp5: edgeOf(32), ic12: edgeOf(64), ic07: edgeOf(128), ic13: edgeOf(256), ic08: edgeOf(256), ic14: edgeOf(512), ic09: edgeOf(512), ic10: edgeOf(1024),
    });
  });

  it("are all in the file for Windows", () => {
    const file = icon("icon.ico");
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    const pictures = Array.from({ length: view.getUint16(4, true) }, (_, index) => {
      const [length, start] = [view.getUint32(14 + 16 * index, true), view.getUint32(18 + 16 * index, true)];
      return clearEdge(file.subarray(start, start + length));
    });
    expect(pictures).toEqual([16, 24, 32, 48, 64, 256].map(edgeOf));
  });
});

describe("the page the browser gets", () => {
  const html = read("apps/web/index.html");

  it("names the icon for tabs and the one for a phone's home screen", () => {
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
  });

  it("gives the browser's own bar the page's color in both modes", () => {
    const css = read("packages/ui/src/styles/globals.css");
    const page = (rule: string) => /--background: (#[0-9a-f]{6});/.exec(css.slice(css.indexOf(rule)))![1];
    expect(BAR_COLORS).toEqual({ light: page(":root,"), dark: page("\n.dark {") });
    for (const mode of ["light", "dark"] as const) {
      expect(html).toContain(`<meta name="theme-color" media="(prefers-color-scheme: ${mode})" content="${BAR_COLORS[mode]}" />`);
    }
  });
});
