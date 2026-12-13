import { describe, expect, it } from "vitest";
import { build } from "../../evaluate.js";
import { samples } from "../../samples.js";
import type { Box, Netlist } from "../../types.js";
import { drawSchematic } from "../draw.js";
import { SCH, boxesOverlap, labelBox } from "../geometry.js";
import { GROUP_CAPTION, layoutSchematic, symbolBoxes, type LaidOutSchematic } from "../layout.js";

const netlistOf = (name: keyof typeof samples): Netlist => build(samples[name].files).netlist;

/** A made-up circuit with every shape of part: a chip, a connector, chains, pull-ups, a test point, an orphan pair. */
function mixedNetlist(): Netlist {
  const pins = (list: [string, string | null, string?][]) => list.map(([number, net, name]) => ({ number, net, name }));
  return {
    parts: [
      {
        ref: "U1",
        footprint: "QFN-16",
        value: "Acme MCU",
        pins: pins([
          ["1", "3V3", "VDD"], ["2", "SDA", "SDA"], ["3", "SCL", "SCL"], ["4", "LED1", "PA4"], ["5", "LED2", "PA5"], ["6", "BTN", "PA6"],
          ["7", null, "NC"], ["8", "GND", "GND"], ["9", "3V3", "VDDA"], ["10", "RST", "NRST"], ["11", "TX", "TXD"], ["12", "RX", "RXD"],
          ["13", null], ["14", null], ["15", "GND", "VSS"], ["16", "XI", "XIN"], ["17", "GND", "EP"],
        ]),
      },
      { ref: "J1", footprint: "PinHeader_1x04_2.54", value: "UART", pins: pins([["1", "3V3", "3V3"], ["2", "TX", "TX"], ["3", "RX", "RX"], ["4", "GND", "GND"]]) },
      { ref: "R1", footprint: "R_0603", value: "330", pins: pins([["1", "LED1"], ["2", "LED1A"]]) },
      { ref: "D1", footprint: "LED_0603", value: "Green", pins: pins([["1", "GND", "K"], ["2", "LED1A", "A"]]) },
      { ref: "R2", footprint: "R_0603", value: "330", pins: pins([["1", "LED2"], ["2", "LED2A"]]) },
      { ref: "D2", footprint: "LED_0603", value: "Red", pins: pins([["1", "GND", "K"], ["2", "LED2A", "A"]]) },
      { ref: "R3", footprint: "R_0603", value: "4.7k", pins: pins([["1", "3V3"], ["2", "SDA"]]) },
      { ref: "R4", footprint: "R_0603", value: "4.7k", pins: pins([["1", "3V3"], ["2", "SCL"]]) },
      { ref: "C1", footprint: "C_0603", value: "100nF", pins: pins([["1", "3V3"], ["2", "GND"]]) },
      { ref: "C2", footprint: "C_0603", value: "1uF", pins: pins([["1", "GND"], ["2", "3V3"]]) },
      { ref: "R5", footprint: "R_0603", value: "10k", pins: pins([["1", "3V3"], ["2", "RST"]]) },
      { ref: "C3", footprint: "C_0603", value: "100nF", pins: pins([["1", "RST"], ["2", "GND"]]) },
      { ref: "TP1", footprint: "TestPoint", value: "SDA", pins: pins([["1", "SDA"]]) },
      { ref: "C4", footprint: "C_0603", value: "22pF", pins: pins([["1", "XI"], ["2", "GND"]]) },
      { ref: "R6", footprint: "R_0603", value: "1M", pins: pins([["1", "ALONE_A"], ["2", "ALONE_B"]]) },
      { ref: "C5", footprint: "C_0603", value: "1nF", pins: pins([["1", "ALONE_B"], ["2", "GND"]]) },
      { ref: "H1", footprint: "MountingHole_M3", pins: [] },
      { ref: "H2", footprint: "MountingHole_M3_Pad", value: "M3", pins: pins([["1", null]]) },
      { ref: "TP9", footprint: "TestPoint", pins: pins([["1", null]]) },
    ],
    nets: [],
  };
}

function withNets(netlist: Netlist, power: string[]): Netlist {
  const nets = new Map<string, { name: string; power: boolean; pins: { ref: string; pin: string }[] }>();
  for (const p of netlist.parts) {
    for (const pin of p.pins) {
      if (!pin.net) continue;
      let n = nets.get(pin.net);
      if (!n) nets.set(pin.net, (n = { name: pin.net, power: power.includes(pin.net), pins: [] }));
      n.pins.push({ ref: p.ref, pin: pin.number });
    }
  }
  return { parts: netlist.parts, nets: [...nets.values()] };
}

const cases: [string, () => Netlist][] = [
  ["the blinker", () => netlistOf("blinker")],
  ["the sensor board", () => netlistOf("sensor")],
  ["a made-up circuit with every kind of part", () => withNets(mixedNetlist(), ["3V3", "GND"])],
];

/** Every box on the sheet, tagged with what it is. */
function boxesOf(s: LaidOutSchematic): { what: string; box: Box }[] {
  return [
    ...s.symbols.flatMap((sym) => symbolBoxes(sym).map((box, i) => ({ what: `${sym.ref}#${i}`, box }))),
    ...s.labels.map((l) => ({ what: `label ${l.net} at ${l.x},${l.y}`, box: labelBox(l) })),
    ...s.groups.map((g) => ({ what: `caption ${g.name}`, box: { minX: g.minX, minY: g.minY, maxX: g.minX + 60, maxY: g.minY + 12 } })),
  ];
}

describe("layoutSchematic", () => {
  for (const [name, make] of cases) {
    describe(name, () => {
      const netlist = make();
      const sheet = layoutSchematic(netlist);

      it("draws every part of the netlist, once", () => {
        expect(sheet.symbols.map((s) => s.ref).sort()).toEqual(netlist.parts.map((p) => p.ref).sort());
        for (const sym of sheet.symbols) {
          const part = netlist.parts.find((p) => p.ref === sym.ref)!;
          expect(sym.pins.map((p) => p.number).sort()).toEqual(part.pins.map((p) => p.number).sort());
        }
      });

      it("overlaps nothing", () => {
        const boxes = boxesOf(sheet);
        const clashes: string[] = [];
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i]!;
            const b = boxes[j]!;
            // A symbol's own boxes (its body and its text) may touch.
            if (a.what.split("#")[0] === b.what.split("#")[0] && a.what.includes("#")) continue;
            if (boxesOverlap(a.box, b.box)) clashes.push(`${a.what} × ${b.what}`);
          }
        }
        expect(clashes).toEqual([]);
      });

      it("wires or labels every pin on a net", () => {
        const at = (x: number, y: number) => `${x},${y}`;
        const missing: string[] = [];
        for (const sym of sheet.symbols) {
          for (const pin of sym.pins) {
            if (!pin.net) continue;
            const labeled = sheet.labels.some((l) => l.net === pin.net && at(l.x, l.y) === at(pin.x, pin.y));
            const wire = sheet.wires.find((w) => w.net === pin.net && w.points.some(([x, y]) => at(x, y) === at(pin.x, pin.y)));
            // A wire either joins two pins (inline parts) or runs under one label (a row of ground pins).
            const wiredToLabel = wire && sheet.labels.some((l) => l.net === pin.net && wire.points.some(([x, y]) => at(x, y) === at(l.x, l.y)));
            const wiredToPin =
              wire &&
              sheet.symbols.some((other) => other.pins.some((p) => p !== pin && p.net === pin.net && wire.points.some(([x, y]) => at(x, y) === at(p.x, p.y))));
            if (!labeled && !wiredToLabel && !wiredToPin) missing.push(`${sym.ref}.${pin.number} (${pin.net})`);
          }
        }
        expect(missing).toEqual([]);
      });

      it("keeps every pin on the grid and inside the sheet", () => {
        for (const sym of sheet.symbols) {
          for (const p of sym.pins) {
            expect(p.x % SCH.grid).toBe(0);
            expect(p.y % SCH.grid).toBe(0);
          }
        }
        for (const { box } of boxesOf(sheet)) {
          expect(box.minX).toBeGreaterThanOrEqual(0);
          expect(box.minY).toBeGreaterThanOrEqual(0);
          expect(box.maxX).toBeLessThanOrEqual(sheet.width);
          expect(box.maxY).toBeLessThanOrEqual(sheet.height);
        }
      });

      it("is the same every time", () => {
        expect(layoutSchematic(make())).toEqual(sheet);
      });

      it("draws to shapes tagged with their part or net", () => {
        const shapes = drawSchematic(sheet);
        expect(shapes.length).toBeGreaterThan(sheet.symbols.length);
        for (const s of shapes) if (!(s.kind === "text" && s.role === "group")) expect(s.ref ?? s.net).toBeTruthy();
      });
    });
  }

  it("puts power up, ground down and wires an LED after its resistor", () => {
    const sheet = layoutSchematic(withNets(mixedNetlist(), ["3V3", "GND"]));
    const u1 = sheet.symbols.find((s) => s.ref === "U1")!;
    const side = (n: string) => u1.pins.find((p) => p.number === n)!.side;
    expect(side("1")).toBe("up");
    expect(side("9")).toBe("up");
    expect(side("8")).toBe("down");
    expect(side("17")).toBe("down");
    // A bus stays on one side: the UART's two pins, I2C's two.
    expect(side("11")).toBe(side("12"));
    expect(side("2")).toBe(side("3"));
    // PA4 → R1 → D1 → GND, drawn in line: R1's and D1's nets are wires, not labels.
    expect(sheet.labels.some((l) => l.net === "LED1" || l.net === "LED1A")).toBe(false);
    expect(sheet.wires.filter((w) => w.net === "LED1" || w.net === "LED1A")).toHaveLength(2);
    const r1 = sheet.symbols.find((s) => s.ref === "R1")!;
    const d1 = sheet.symbols.find((s) => s.ref === "D1")!;
    expect(r1.pins[0]!.y).toBe(d1.pins[0]!.y);
    // One symbol for the row of ground pins, joined by a wire.
    const groundLabelsOnU1 = sheet.labels.filter((l) => l.net === "GND" && u1.pins.some((p) => p.x === l.x && p.y === l.y));
    expect(groundLabelsOnU1).toHaveLength(1);
    expect(groundLabelsOnU1[0]!.side).toBe("down");
    expect(groundLabelsOnU1[0]!.power).toBe(true);
    // A decoupling capacitor stands with its supply up.
    const c2 = sheet.symbols.find((s) => s.ref === "C2")!;
    expect(c2.pins.find((p) => p.side === "up")!.net).toBe("3V3");
  });

  it("puts parts with no connected pins in a Mechanical group at the bottom, with no wires or labels", () => {
    const netlist = netlistOf("sensor");
    const holes = netlist.parts.filter((p) => p.pins.every((pin) => !pin.net)).map((p) => p.ref);
    expect(holes).toEqual(expect.arrayContaining(["H1", "H2", "H3", "H4"]));
    const sheet = layoutSchematic(netlist);
    expect(sheet.groups.map((g) => g.name)).toEqual(["Mechanical"]);
    const group = sheet.groups[0]!;
    const others = sheet.symbols.filter((s) => !holes.includes(s.ref));
    for (const ref of holes) {
      const sym = sheet.symbols.find((s) => s.ref === ref)!;
      expect(sym).toBeTruthy();
      expect(sym.x).toBeGreaterThanOrEqual(group.minX);
      expect(sym.y).toBeGreaterThanOrEqual(group.minY + GROUP_CAPTION - 10);
      // Under everything else.
      for (const o of others) expect(sym.y).toBeGreaterThan(o.y + o.height);
      for (const pin of sym.pins) {
        expect(sheet.labels.some((l) => l.x === pin.x && l.y === pin.y)).toBe(false);
        expect(sheet.wires.some((w) => w.points.some(([x, y]) => x === pin.x && y === pin.y))).toBe(false);
      }
    }
    expect(drawSchematic(sheet).some((s) => s.kind === "text" && s.role === "group" && s.text === "Mechanical")).toBe(true);
  });

  it("draws a sheet of mechanical parts alone", () => {
    const sheet = layoutSchematic({ parts: [{ ref: "H1", footprint: "MountingHole_M3", pins: [] }], nets: [] });
    expect(sheet.symbols.map((s) => s.ref)).toEqual(["H1"]);
    expect(sheet.symbols[0]!.x).toBeGreaterThan(0);
  });

  it("lays out an empty circuit", () => {
    expect(layoutSchematic({ parts: [], nets: [] })).toMatchObject({ symbols: [], wires: [], labels: [] });
  });
});
