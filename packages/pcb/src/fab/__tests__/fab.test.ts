import { describe, expect, it } from "vitest";
import { bomRows } from "../../bom.js";
import { makeShape, padPolygon, padShape, pointInPolygon, rotatePoint, shapeDistance } from "../../geometry.js";
import type { BoardPad, Point } from "../../types.js";
import { csvField } from "../csv.js";
import { exportFab, fileStem } from "../index.js";
import { clipPolyline, MIN_THERMAL_GAP, SILK_TO_MASK } from "../plot.js";
import { attrValue, padAperture } from "../gerber.js";
import { fixture } from "./fixture.js";
import { readExcellon, readGerber, unzip, type ReadAperture, type ReadGerber, type Pt } from "./gerber-reader.js";

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);
const close = (a: number, b: number, eps = 1e-4) => Math.abs(a - b) <= eps;
const near = (a: Pt | Point, b: Pt | Point, eps = 1e-4) => close(a[0], b[0], eps) && close(a[1], b[1], eps);

const built = fixture();
const { board, netlist } = built;
const { files, warnings } = exportFab(board, netlist, { name: "Blink test" });
const gerber = (suffix: string): ReadGerber => {
  const name = Object.keys(files).find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`no ${suffix}`);
  return readGerber(text(files[name]));
};
const placed = new Set(board.parts.filter((p) => p.placed).map((p) => p.ref));
const padsOn = (side: "top" | "bottom") => board.pads.filter((p) => placed.has(p.ref) && p.layers.includes(side));
const padNamed = (ref: string, number: string) => board.pads.find((p) => p.ref === ref && p.number === number)!;

/** The axis-aligned box an aperture covers when flashed at the origin. */
function apertureBox(ap: ReadAperture): [number, number, number, number] {
  const p = ap.params;
  const pts: [number, number, number][] = [];
  switch (ap.shape) {
    case "C":
      return [-p[0]! / 2, -p[0]! / 2, p[0]! / 2, p[0]! / 2];
    case "R":
    case "O":
      return [-p[0]! / 2, -p[1]! / 2, p[0]! / 2, p[1]! / 2];
    case "OFRect":
      for (let i = 0; i < 8; i += 2) pts.push([p[i]!, p[i + 1]!, 0]);
      break;
    case "OFRoundRect":
      for (let i = 1; i < 9; i += 2) pts.push([p[i]!, p[i + 1]!, p[0]! / 2]);
      break;
    case "OFOval":
      pts.push([p[1]!, p[2]!, p[0]! / 2], [p[3]!, p[4]!, p[0]! / 2]);
      break;
    default:
      throw new Error(`unknown aperture ${ap.shape}`);
  }
  return [Math.min(...pts.map((q) => q[0] - q[2])), Math.min(...pts.map((q) => q[1] - q[2])), Math.max(...pts.map((q) => q[0] + q[2])), Math.max(...pts.map((q) => q[1] + q[2]))];
}

/** The box a pad (grown by g) covers around its center, from the core's own pad polygon. */
function padBox(pad: BoardPad, g = 0): [number, number, number, number] {
  const poly = padPolygon({ ...pad, x: 0, y: 0 }, g, 64);
  return [Math.min(...poly.map((q) => q[0])), Math.min(...poly.map((q) => q[1])), Math.max(...poly.map((q) => q[0])), Math.max(...poly.map((q) => q[1]))];
}

function sameBox(a: number[], b: number[], eps = 2e-3) {
  return a.every((v, i) => close(v, b[i]!, eps));
}

describe("exportFab: files", () => {
  it("names every file after the design, KiCad-style with Protel extensions, the zip last", () => {
    expect(Object.keys(files)).toEqual([
      "Blink-test-F_Cu.gtl",
      "Blink-test-B_Cu.gbl",
      "Blink-test-F_Mask.gts",
      "Blink-test-B_Mask.gbs",
      "Blink-test-F_Silkscreen.gto",
      "Blink-test-B_Silkscreen.gbo",
      "Blink-test-F_Paste.gtp",
      "Blink-test-B_Paste.gbp",
      "Blink-test-Edge_Cuts.gm1",
      "Blink-test-PTH.drl",
      "Blink-test-NPTH.drl",
      "bom.csv",
      "positions.csv",
      "Blink-test-fab.zip",
    ]);
    expect(fileStem("Sensor board")).toBe("Sensor-board");
    expect(fileStem("  ")).toBe("board");
    expect(fileStem(undefined)).toBe("board");
    expect(fileStem("Ünïcode / v2 (rev A)")).toBe("ncode-v2-rev-A");
  });

  it("makes the same bytes every time", () => {
    const again = exportFab(board, netlist, { name: "Blink test" }).files;
    for (const [name, bytes] of Object.entries(files)) expect(Buffer.from(again[name]!).equals(Buffer.from(bytes))).toBe(true);
  });

  it("warns about the part that isn't placed", () => {
    expect(warnings.some((w) => w.startsWith("D1 isn't placed"))).toBe(true);
  });

  it("writes valid X2 headers and ends every Gerber", () => {
    const expected: Record<string, [string, string]> = {
      "F_Cu.gtl": ["Copper,L1,Top", "Positive"],
      "B_Cu.gbl": ["Copper,L2,Bot", "Positive"],
      "F_Mask.gts": ["Soldermask,Top", "Negative"],
      "B_Mask.gbs": ["Soldermask,Bot", "Negative"],
      "F_Silkscreen.gto": ["Legend,Top", "Positive"],
      "B_Silkscreen.gbo": ["Legend,Bot", "Positive"],
      "F_Paste.gtp": ["Paste,Top", "Positive"],
      "B_Paste.gbp": ["Paste,Bot", "Positive"],
      "Edge_Cuts.gm1": ["Profile,NP", "Positive"],
    };
    for (const [suffix, [fn, polarity]] of Object.entries(expected)) {
      const g = gerber(suffix);
      expect(g.fileAttrs[".FileFunction"]).toBe(fn);
      expect(g.fileAttrs[".FilePolarity"]).toBe(polarity);
      expect(g.fileAttrs[".GenerationSoftware"]).toBe("Otterflo,otterflo-pcb");
      expect(g.ended).toBe(true);
      const raw = text(files[Object.keys(files).find((n) => n.endsWith(suffix))!]);
      expect(raw).toContain("%FSLAX46Y46*%\n%MOMM*%");
    }
  });
});

describe("exportFab: copper", () => {
  for (const side of ["top", "bottom"] as const) {
    it(`flashes every placed ${side} pad once, at its center, with its shape, pad and net attributes`, () => {
      const g = gerber(side === "top" ? "F_Cu.gtl" : "B_Cu.gbl");
      const pads = padsOn(side);
      const flashes = g.flashes.filter((f) => f.dark && (f.aperture.fn === "SMDPad,CuDef" || f.aperture.fn === "ComponentPad"));
      expect(flashes).toHaveLength(pads.length);
      for (const pad of pads) {
        const hits = flashes.filter((f) => near(f.at, [pad.x, pad.y]) && f.attrs[".P"] === `${pad.ref},${pad.number}`);
        expect(hits, `${pad.ref} pin ${pad.number}`).toHaveLength(1);
        const f = hits[0]!;
        expect(f.attrs[".C"]).toBe(pad.ref);
        expect(f.attrs[".N"]).toBe(pad.net ?? undefined);
        expect(f.aperture.fn).toBe(pad.drill !== undefined ? "ComponentPad" : "SMDPad,CuDef");
        expect(sameBox(apertureBox(f.aperture), padBox(pad)), `${pad.ref} pin ${pad.number} aperture ${f.aperture.template}`).toBe(true);
      }
      // Nothing of the unplaced D1.
      for (const pad of board.pads.filter((p) => p.ref === "D1")) expect(g.flashes.some((f) => near(f.at, [pad.x, pad.y]))).toBe(false);
    });

    it(`draws every ${side} track segment with a round aperture of its width and its net`, () => {
      const g = gerber(side === "top" ? "F_Cu.gtl" : "B_Cu.gbl");
      const draws = g.draws.filter((d) => d.dark && d.aperture.fn === "Conductor");
      const tracks = board.tracks.filter((t) => t.layer === side);
      const segments = tracks.reduce((n, t) => n + t.points.length - 1, 0);
      expect(draws).toHaveLength(segments);
      for (const t of tracks) {
        for (let i = 0; i + 1 < t.points.length; i++) {
          const d = draws.find((x) => near(x.from, t.points[i]!) && near(x.to, t.points[i + 1]!));
          expect(d, `${t.net} segment ${i}`).toBeTruthy();
          expect(d!.aperture.shape).toBe("C");
          expect(d!.aperture.params[0]).toBeCloseTo(t.width, 6);
          expect(d!.attrs[".N"]).toBe(t.net);
        }
      }
    });

    it(`flashes every via on the ${side} copper`, () => {
      const g = gerber(side === "top" ? "F_Cu.gtl" : "B_Cu.gbl");
      const vias = g.flashes.filter((f) => f.dark && f.aperture.fn === "ViaPad");
      expect(vias).toHaveLength(board.vias.length);
      for (const v of board.vias) {
        const f = vias.find((x) => near(x.at, [v.x, v.y]))!;
        expect(f.aperture.template).toBe(`C,${v.diameter}`);
        expect(f.attrs[".N"]).toBe(v.net);
      }
    });
  }

  it("flashes pads turned 30° with our corner-point macro, and right angles with standard apertures", () => {
    const g = gerber("F_Cu.gtl");
    const turned = g.flashes.filter((f) => f.attrs[".C"] === "R3");
    expect(turned).toHaveLength(2);
    for (const f of turned) expect(f.aperture.shape).toBe("OFRoundRect");
    expect(g.macros.OFRoundRect).toBeTruthy();
    const header = g.flashes.find((f) => f.attrs[".P"] === "J1,1")!;
    expect(header.aperture.template).toBe("R,1.7X1.7");
    expect(g.flashes.find((f) => f.attrs[".P"] === "J1,2")!.aperture.template).toBe("C,1.7");
  });

  it("writes standard apertures and macros for every pad shape and angle", () => {
    const base = { width: 2, height: 1, cornerRadius: 0.25 };
    expect(padAperture({ ...base, shape: "rect", rotation: 0 }).template).toBe("R,2X1");
    expect(padAperture({ ...base, shape: "rect", rotation: 90 }).template).toBe("R,1X2");
    expect(padAperture({ ...base, shape: "rect", rotation: 270 }).template).toBe("R,1X2");
    expect(padAperture({ ...base, shape: "oval", rotation: 180 }).template).toBe("O,2X1");
    expect(padAperture({ ...base, shape: "circle", rotation: 45 }).template).toBe("C,2");
    expect(padAperture({ ...base, shape: "rect", rotation: 45 }).macro).toBe("OFRect");
    expect(padAperture({ ...base, shape: "oval", rotation: 45 }).macro).toBe("OFOval");
    expect(padAperture({ ...base, shape: "roundrect", rotation: 0 }).template).toBe("OFRoundRect,0.5X-0.75X-0.25X0.75X-0.25X0.75X0.25X-0.75X0.25");
    // A corner radius of half the short side is an oval; none is a rectangle.
    expect(padAperture({ ...base, shape: "roundrect", rotation: 0, cornerRadius: 0.5 }).template).toBe("O,2X1");
    expect(padAperture({ ...base, shape: "roundrect", rotation: 0, cornerRadius: 0 }).template).toBe("R,2X1");
    const rect = padAperture({ ...base, shape: "rect", rotation: 30 });
    const [c1x, c1y] = rotatePoint([-1, -0.5], 30);
    expect(rect.template.startsWith(`OFRect,${Number(c1x.toFixed(6))}X${Number(c1y.toFixed(6))}X`)).toBe(true);
  });

  it("escapes attribute characters the format reserves", () => {
    expect(attrValue("GND")).toBe("GND");
    expect(attrValue("A,B*C%D")).toBe("A\\u002CB\\u002AC\\u0025D");
  });
});

describe("exportFab: the bottom GND pour", () => {
  const g = gerber("B_Cu.gbl");
  const rules = board.rules;

  it("fills the board outline as a GND conductor region, then clears outside and along the edge", () => {
    const fill = g.regions.find((r) => r.dark && r.fn === "Conductor");
    expect(fill).toBeTruthy();
    expect(fill!.attrs[".N"]).toBe("GND");
    for (const p of board.outline) expect(fill!.points.some((q) => near(q, p))).toBe(true);
    expect(g.regions.some((r) => !r.dark)).toBe(true);
    const band = g.draws.filter((d) => !d.dark && close(d.aperture.params[0]!, 2 * rules.edgeClearance));
    expect(band.length).toBe(board.outline.length);
  });

  it("gives the zone net's pads thermal reliefs: a gap, then four spokes", () => {
    const pad = padNamed("J1", "2");
    expect(pad.net).toBe("GND");
    const gap = Math.max(rules.clearance, MIN_THERMAL_GAP);
    const clear = g.flashes.find((f) => !f.dark && near(f.at, [pad.x, pad.y]) && f.aperture.fn === "Other,ThermalRelief");
    expect(clear?.aperture.template).toBe(`C,${pad.width + 2 * gap}`);
    const spokes = g.draws.filter((d) => d.dark && d.aperture.fn === "Other,ThermalRelief" && near(d.from, [pad.x, pad.y]));
    expect(spokes).toHaveLength(4);
    for (const s of spokes) expect(Math.hypot(s.to[0] - pad.x, s.to[1] - pad.y)).toBeGreaterThan(pad.width / 2 + gap);
  });

  it("keeps every other net's copper the clearance away", () => {
    const c = rules.clearance;
    const vcc = padNamed("J1", "1");
    const cleared = g.flashes.find((f) => !f.dark && near(f.at, [vcc.x, vcc.y]) && f.aperture.fn === "Other,Clearance");
    expect(cleared).toBeTruthy();
    expect(sameBox(apertureBox(cleared!.aperture), padBox(vcc, c))).toBe(true);
    const via = board.vias.find((v) => v.net === "DIS")!;
    expect(g.flashes.find((f) => !f.dark && near(f.at, [via.x, via.y]))?.aperture.template).toBe(`C,${via.diameter + 2 * c}`);
    const gndVia = board.vias.find((v) => v.net === "GND")!;
    expect(g.flashes.some((f) => !f.dark && near(f.at, [gndVia.x, gndVia.y]))).toBe(false);
    const track = board.tracks.find((t) => t.layer === "bottom")!;
    const trackClear = g.draws.filter((d) => !d.dark && near(d.from, track.points[0]!));
    expect(trackClear[0]?.aperture.params[0]).toBeCloseTo(track.width + 2 * c, 6);
    // The bottom part's pads (C2) on another net, and the mounting hole.
    const c2 = padNamed("C2", "1");
    expect(g.flashes.some((f) => !f.dark && near(f.at, [c2.x, c2.y]))).toBe(true);
    const hole = padNamed("H1", "1");
    const holeClear = g.flashes.find((f) => !f.dark && near(f.at, [hole.x, hole.y]))!;
    expect(holeClear.aperture.params[0]).toBeCloseTo(hole.drill! + 2 * Math.max(c, rules.edgeClearance), 6);
  });

  it("draws the copper itself after the pour, so the pour never covers a pad", () => {
    const raw = text(files["Blink-test-B_Cu.gbl"]);
    expect(raw.lastIndexOf("%LPC*%")).toBeLessThan(raw.indexOf("D03*", raw.lastIndexOf("%LPD*%")));
  });

  it("gives reliefs only to pads inside a zone, with spokes that stay in it", () => {
    const zone: Point[] = [[-3, 14], [14, 14.8], [14, 25], [-3, 25]];
    const partial = fixture((layout) => {
      (layout.zones as unknown[]).push({ net: "GND", layer: "top", outline: zone });
    });
    const out = exportFab(partial.board, partial.netlist, { name: "partial" });
    const top = readGerber(text(out.files["partial-F_Cu.gtl"]));
    const spokes = top.draws.filter((d) => d.dark && d.aperture.fn === "Other,ThermalRelief");
    const tp1 = partial.board.pads.find((p) => p.ref === "TP1")!;
    const j1 = partial.board.pads.find((p) => p.ref === "J1" && p.number === "2")!;
    expect(spokes.filter((s) => near(s.from, [tp1.x, tp1.y]))).toHaveLength(4);
    expect(spokes.some((s) => near(s.from, [j1.x, j1.y]))).toBe(false);
    for (const s of spokes) expect(pointInPolygon(s.to, zone)).toBe(true);
    // The part of the zone past the board's left edge is cleared away.
    expect(top.regions.some((r) => !r.dark && r.points.some((p) => p[0] < -3))).toBe(true);
  });

  it("pours one net per layer and says so when a second net asks for the same layer", () => {
    const two = fixture((layout) => {
      layout.zones = [
        { net: "GND", layer: "bottom", outline: "board" },
        { net: "VCC", layer: "bottom", outline: [[1, 1], [10, 1], [10, 10], [1, 10]] },
      ];
    });
    const out = exportFab(two.board, two.netlist, { name: "two" });
    expect(out.warnings.some((w) => w.includes("zone VCC on the bottom layer left unfilled"))).toBe(true);
    const g2 = readGerber(text(out.files["two-B_Cu.gbl"]));
    expect(g2.regions.filter((r) => r.dark && r.attrs[".N"] === "VCC")).toHaveLength(0);
  });
});

describe("exportFab: mask, paste, silk, outline", () => {
  it("opens the mask over each pad by the mask margin, over non-plated holes, and tents vias", () => {
    const m = board.rules.maskMargin;
    for (const side of ["top", "bottom"] as const) {
      const g = gerber(side === "top" ? "F_Mask.gts" : "B_Mask.gbs");
      const pads = padsOn(side);
      const holes = board.pads.filter((p) => placed.has(p.ref) && !p.layers.length);
      expect(g.flashes).toHaveLength(pads.length + holes.length);
      for (const pad of pads) {
        const f = g.flashes.find((x) => near(x.at, [pad.x, pad.y]))!;
        expect(sameBox(apertureBox(f.aperture), padBox(pad, m)), `${pad.ref} ${pad.number}`).toBe(true);
      }
      for (const h of holes) expect(g.flashes.find((x) => near(x.at, [h.x, h.y]))!.aperture.params[0]).toBeCloseTo(h.drill! + 2 * m, 6);
      for (const v of board.vias) expect(g.flashes.some((x) => near(x.at, [v.x, v.y]))).toBe(false);
    }
  });

  it("puts paste on surface-mount pads of parts that get populated", () => {
    const top = gerber("F_Paste.gtp");
    const expected = padsOn("top").filter((p) => p.drill === undefined && !["R9", "TP1"].includes(p.ref));
    expect(top.flashes).toHaveLength(expected.length);
    expect(top.flashes.some((f) => f.attrs[".C"] === "R9")).toBe(false);
    const bottom = gerber("B_Paste.gbp");
    expect(bottom.flashes.map((f) => f.at)).toHaveLength(2);
  });

  it("keeps silkscreen off every pad by the mask margin and a little more", () => {
    const m = board.rules.maskMargin;
    for (const side of ["top", "bottom"] as const) {
      const g = gerber(side === "top" ? "F_Silkscreen.gto" : "B_Silkscreen.gbo");
      const shapes = padsOn(side).map((p) => padShape(p));
      for (const d of g.draws) {
        const seg = makeShape([d.from, d.to], d.aperture.params[0]! / 2);
        for (const s of shapes) expect(shapeDistance(seg, s)).toBeGreaterThanOrEqual(m + SILK_TO_MASK - 1e-3);
      }
    }
  });

  it("draws each placed part's reference in stroke text", () => {
    const g = gerber("F_Silkscreen.gto");
    for (const s of board.silk) {
      const item = s.item;
      if (s.layer !== "top" || item.kind !== "text" || !item.ref || !placed.has(s.ref!)) continue;
      const strokes = g.draws.filter((d) => Math.hypot(d.from[0] - item.at[0], d.from[1] - item.at[1]) < item.size * item.text.length);
      expect(strokes.length, s.ref).toBeGreaterThan(1);
    }
    expect(g.draws.some((d) => Math.hypot(d.from[0] - 9.5, d.from[1] - 16.5) < 1)).toBe(false);
  });

  it("traces the board outline as one closed profile", () => {
    const g = gerber("Edge_Cuts.gm1");
    expect(g.draws).toHaveLength(board.outline.length);
    expect(g.draws.every((d) => d.aperture.fn === "Profile")).toBe(true);
    for (let i = 0; i < g.draws.length; i++) expect(near(g.draws[i]!.to, g.draws[(i + 1) % g.draws.length]!.from)).toBe(true);
    expect(near(g.draws[0]!.from, board.outline[0]!)).toBe(true);
  });
});

describe("exportFab: drill files", () => {
  it("drills vias and plated pads in the plated file, in millimeters", () => {
    const d = readExcellon(text(files["Blink-test-PTH.drl"]));
    expect(d.plated).toBe(true);
    const expected = [
      ...board.vias.map((v) => ({ at: [v.x, v.y] as Point, d: v.drill })),
      ...board.pads.filter((p) => placed.has(p.ref) && p.drill !== undefined && p.layers.length).map((p) => ({ at: [p.x, p.y] as Point, d: p.drill! })),
    ];
    expect(d.holes).toHaveLength(expected.length);
    for (const e of expected) expect(d.holes.some((h) => near(h.at, e.at) && close(h.diameter, e.d))).toBe(true);
    expect([...d.tools.values()].sort()).toEqual([0.3, 1]);
  });

  it("drills holes without copper in the non-plated file", () => {
    const d = readExcellon(text(files["Blink-test-NPTH.drl"]));
    expect(d.plated).toBe(false);
    const hole = padNamed("H1", "1");
    expect(d.holes).toEqual([{ at: [hole.x, hole.y], diameter: 3.2, tool: "T1" }]);
  });

  it("writes no non-plated file when the board has no such holes", () => {
    const plain = fixture((layout) => {
      delete (layout.placements as Record<string, unknown>).H1;
    });
    const names = Object.keys(exportFab(plain.board, plain.netlist).files);
    expect(names).toContain("board-PTH.drl");
    expect(names).not.toContain("board-NPTH.drl");
  });
});

describe("exportFab: BOM and positions", () => {
  /** RFC 4180 rows (no line breaks inside fields in these files). */
  const parse = (csv: string) =>
    csv
      .trimEnd()
      .split("\n")
      .map((line) => {
        const fields: string[] = [];
        let i = 0;
        while (i <= line.length) {
          if (line[i] === '"') {
            let j = i + 1;
            let value = "";
            while (j < line.length) {
              if (line[j] === '"' && line[j + 1] === '"') {
                value += '"';
                j += 2;
              } else if (line[j] === '"') break;
              else value += line[j++];
            }
            fields.push(value);
            i = j + 2;
          } else {
            const end = line.indexOf(",", i);
            fields.push(line.slice(i, end < 0 ? line.length : end));
            i = end < 0 ? line.length + 1 : end + 1;
          }
        }
        return fields;
      });

  it("lists the BOM's groups as bomRows does, DNP parts left out", () => {
    const rows = parse(text(files["bom.csv"]));
    expect(rows[0]).toEqual(["References", "Quantity", "Value", "Footprint", "MPN"]);
    const expected = bomRows(netlist).map((r) => [r.refs.join(","), String(r.quantity), r.value, r.footprint, r.mpn]);
    expect(rows.slice(1)).toEqual(expected);
    const refs = rows.slice(1).flatMap((r) => r[0]!.split(","));
    expect(refs).toContain("D1");
    for (const dnp of ["R9", "TP1", "H1"]) expect(refs).not.toContain(dnp);
  });

  it("places every populated, placed part: center, rotation and side", () => {
    const rows = parse(text(files["positions.csv"]));
    expect(rows[0]).toEqual(["Ref", "Value", "Footprint", "X", "Y", "Rotation", "Side"]);
    const refs = rows.slice(1).map((r) => r[0]);
    expect(refs).toEqual(["C1", "C2", "C3", "J1", "R1", "R2", "R3", "U1"]);
    const byRef = Object.fromEntries(rows.slice(1).map((r) => [r[0], r]));
    expect(byRef.R3).toEqual(["R3", "470", "R_0805", "9.5000", "5.5000", "30.00", "top"]);
    expect(byRef.C2).toEqual(["C2", "10nF", "C_0805", "21.5000", "5.5000", "90.00", "bottom"]);
  });

  it("quotes CSV fields with commas, quotes and line breaks", () => {
    expect(csvField("10k")).toBe("10k");
    expect(csvField("R1,R2")).toBe('"R1,R2"');
    expect(csvField('2" wide')).toBe('"2"" wide"');
    expect(csvField("a\nb")).toBe('"a\nb"');
  });
});

describe("exportFab: the zip", () => {
  it("holds every other file, byte for byte, readable by zlib", () => {
    const entries = unzip(files["Blink-test-fab.zip"]!);
    const others = Object.keys(files).filter((n) => !n.endsWith(".zip"));
    expect(Object.keys(entries)).toEqual(others);
    for (const name of others) expect(Buffer.from(entries[name]!).equals(Buffer.from(files[name]!))).toBe(true);
  });
});

describe("silk clipping", () => {
  const pad = padShape({ x: 0, y: 0, width: 1, height: 1, rotation: 0, shape: "circle", cornerRadius: 0 });
  const clips = [{ shape: pad, keep: 0.5 + 0.1 }];

  it("cuts a line where it crosses a pad, leaving two pieces clear of it", () => {
    const pieces = clipPolyline([[-3, 0], [3, 0]], 0.2, clips);
    expect(pieces).toHaveLength(2);
    expect(pieces[0]![1]![0]).toBeCloseTo(-0.7, 6);
    expect(pieces[1]![0]![0]).toBeCloseTo(0.7, 6);
  });

  it("keeps a polyline that stays clear in one piece, and joins pieces across corners", () => {
    expect(clipPolyline([[-3, 2], [3, 2], [3, 4]], 0.2, clips)).toEqual([[[-3, 2], [3, 2], [3, 4]]]);
    const around = clipPolyline([[-3, 0], [-2, 0], [-2, 3], [3, 3]], 0.2, clips);
    expect(around).toHaveLength(1);
    expect(around[0]).toHaveLength(4);
  });

  it("drops a line entirely over a pad", () => {
    expect(clipPolyline([[-0.2, 0], [0.2, 0]], 0.2, clips)).toEqual([]);
  });
});

