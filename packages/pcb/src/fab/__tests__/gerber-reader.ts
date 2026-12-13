import { inflateRawSync } from "node:zlib";

/*
 * Readers for the tests: a Gerber reader that understands what our writer emits (and the common
 * subset of RS-274X around it: FS, MO, AD with C/R/O and macros, AM, D01/D02/D03 with modal
 * coordinates, G36/G37 regions, LPD/LPC, TF/TA/TO/TD attributes), an Excellon reader, and an unzip
 * on node's zlib. Written from the format specifications, for checking our own output only.
 */

export type Pt = [number, number];

export interface ReadAperture {
  code: number;
  template: string;
  shape: string;
  params: number[];
  fn?: string;
}

export interface ReadFlash {
  at: Pt;
  aperture: ReadAperture;
  dark: boolean;
  attrs: Record<string, string>;
}

export interface ReadDraw {
  from: Pt;
  to: Pt;
  aperture: ReadAperture;
  dark: boolean;
  attrs: Record<string, string>;
}

export interface ReadRegion {
  points: Pt[];
  dark: boolean;
  fn?: string;
  attrs: Record<string, string>;
}

export interface ReadGerber {
  fileAttrs: Record<string, string>;
  macros: Record<string, string[]>;
  apertures: Map<number, ReadAperture>;
  flashes: ReadFlash[];
  draws: ReadDraw[];
  regions: ReadRegion[];
  ended: boolean;
}

export function readGerber(text: string): ReadGerber {
  const out: ReadGerber = { fileAttrs: {}, macros: {}, apertures: new Map(), flashes: [], draws: [], regions: [], ended: false };
  let intDigits = 4;
  let decDigits = 6;
  let unitsMm = false;
  let x = 0;
  let y = 0;
  let current: ReadAperture | null = null;
  let dark = true;
  let inRegion = false;
  let contour: Pt[] = [];
  const apertureAttrs: Record<string, string> = {};
  const objectAttrs: Record<string, string> = {};
  const value = (s: string) => Number(s) / 10 ** decDigits;

  // Split into extended commands (%…%) and word commands (…*).
  let i = 0;
  const src = text.replace(/\r/g, "");
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === "\n" || ch === " ") {
      i++;
      continue;
    }
    if (ch === "%") {
      const end = src.indexOf("%", i + 1);
      if (end < 0) throw new Error("unterminated extended command");
      const body = src.slice(i + 1, end);
      i = end + 1;
      const words = body.split("*").map((w) => w.replace(/\n/g, "")).filter((w) => w.length);
      const head = words[0]!;
      if (head.startsWith("FS")) {
        const m = /^FSLAX(\d)(\d)Y(\d)(\d)$/.exec(head);
        if (!m) throw new Error(`unsupported FS ${head}`);
        intDigits = Number(m[1]);
        decDigits = Number(m[2]);
        void intDigits;
      } else if (head.startsWith("MO")) unitsMm = head === "MOMM";
      else if (head.startsWith("AM")) out.macros[head.slice(2)] = words.slice(1);
      else if (head.startsWith("ADD")) {
        const m = /^ADD(\d+)([A-Za-z_][A-Za-z0-9_.]*),?(.*)$/.exec(head);
        if (!m) throw new Error(`bad AD ${head}`);
        const params = m[3] ? m[3].split("X").map(Number) : [];
        out.apertures.set(Number(m[1]), { code: Number(m[1]), template: `${m[2]},${m[3]}`, shape: m[2]!, params, fn: apertureAttrs[".AperFunction"] });
      } else if (head === "LPD") dark = true;
      else if (head === "LPC") dark = false;
      else if (head.startsWith("TF")) {
        const [name, ...rest] = head.slice(2).split(",");
        out.fileAttrs[name!] = rest.join(",");
      } else if (head.startsWith("TA")) {
        const [name, ...rest] = head.slice(2).split(",");
        apertureAttrs[name!] = rest.join(",");
      } else if (head.startsWith("TO")) {
        const [name, ...rest] = head.slice(2).split(",");
        objectAttrs[name!] = rest.join(",");
      } else if (head.startsWith("TD")) {
        const name = head.slice(2);
        if (!name) {
          for (const k of Object.keys(apertureAttrs)) delete apertureAttrs[k];
          for (const k of Object.keys(objectAttrs)) delete objectAttrs[k];
        } else {
          delete apertureAttrs[name];
          delete objectAttrs[name];
        }
      } else throw new Error(`unsupported extended command ${head}`);
      continue;
    }
    const end = src.indexOf("*", i);
    if (end < 0) throw new Error("unterminated word");
    const word = src.slice(i, end);
    i = end + 1;
    if (word.startsWith("G04")) continue;
    if (word === "G01" || word === "G75") continue;
    if (word === "G36") {
      inRegion = true;
      contour = [];
      continue;
    }
    if (word === "G37") {
      if (contour.length) out.regions.push({ points: contour, dark, fn: apertureAttrs[".AperFunction"], attrs: { ...objectAttrs } });
      inRegion = false;
      contour = [];
      continue;
    }
    if (word === "M02") {
      out.ended = true;
      break;
    }
    const sel = /^D(\d+)$/.exec(word);
    if (sel && Number(sel[1]) >= 10) {
      current = out.apertures.get(Number(sel[1])) ?? null;
      if (!current) throw new Error(`aperture D${sel[1]} used before it is defined`);
      continue;
    }
    const m = /^(?:X(-?\d+))?(?:Y(-?\d+))?D0([123])$/.exec(word);
    if (!m) throw new Error(`unsupported word ${word}`);
    if (!unitsMm) throw new Error("units must be set before coordinates");
    const nx = m[1] !== undefined ? value(m[1]) : x;
    const ny = m[2] !== undefined ? value(m[2]) : y;
    const op = m[3];
    if (inRegion) {
      if (op === "2") {
        if (contour.length) out.regions.push({ points: contour, dark, fn: apertureAttrs[".AperFunction"], attrs: { ...objectAttrs } });
        contour = [[nx, ny]];
      } else if (op === "1") contour.push([nx, ny]);
      else throw new Error("flash inside a region");
    } else if (op === "1") {
      if (!current) throw new Error("draw without an aperture");
      out.draws.push({ from: [x, y], to: [nx, ny], aperture: current, dark, attrs: { ...objectAttrs } });
    } else if (op === "3") {
      if (!current) throw new Error("flash without an aperture");
      out.flashes.push({ at: [nx, ny], aperture: current, dark, attrs: { ...objectAttrs } });
    }
    x = nx;
    y = ny;
  }
  return out;
}

export interface ReadDrill {
  plated: boolean | null;
  tools: Map<string, number>;
  holes: { at: Pt; diameter: number; tool: string }[];
}

export function readExcellon(text: string): ReadDrill {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: ReadDrill = { plated: null, tools: new Map(), holes: [] };
  if (lines[0] !== "M48") throw new Error("no M48 header");
  let header = true;
  let metric = false;
  let tool: string | null = null;
  for (const line of lines.slice(1)) {
    if (!line) continue;
    if (line.startsWith(";")) {
      const m = /TF\.FileFunction,(Plated|NonPlated)/.exec(line);
      if (m) out.plated = m[1] === "Plated";
      continue;
    }
    if (header) {
      if (line === "%") header = false;
      else if (line.startsWith("METRIC")) metric = true;
      else if (/^T\d+C/.test(line)) {
        const t = /^(T\d+)C([\d.]+)$/.exec(line)!;
        out.tools.set(t[1]!, Number(t[2]));
      } else if (line !== "FMAT,2") throw new Error(`unknown header line ${line}`);
      continue;
    }
    if (line === "G90" || line === "G05") continue;
    if (line === "M30") break;
    if (/^T\d+$/.test(line)) {
      if (!out.tools.has(line)) throw new Error(`tool ${line} not defined`);
      tool = line;
      continue;
    }
    const c = /^X(-?[\d.]+)Y(-?[\d.]+)$/.exec(line);
    if (!c) throw new Error(`unknown line ${line}`);
    if (!tool) throw new Error("hole before a tool");
    if (!metric) throw new Error("not metric");
    out.holes.push({ at: [Number(c[1]), Number(c[2])], diameter: out.tools.get(tool)!, tool });
  }
  return out;
}

/** Reads a zip's central directory and inflates every entry. */
export function unzip(bytes: Uint8Array): Record<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("no end of central directory");
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const out: Record<string, Uint8Array> = {};
  const decoder = new TextDecoder();
  for (let k = 0; k < count; k++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error("bad central directory entry");
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (view.getUint32(local, true) !== 0x04034b50) throw new Error("bad local header");
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    out[name] = method === 8 ? new Uint8Array(inflateRawSync(data)) : method === 0 ? data.slice() : (() => { throw new Error(`method ${method}`); })();
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
