import { describe, expect, it } from "vitest";
import { padShape, shapeDistance } from "../../geometry.js";
import { landPattern, FILLETS } from "../ipc.js";
import { closeFootprints, FAMILIES, findFootprint, footprintNames } from "../library.js";

const every = [...new Set([...footprintNames(), "PinHeader_1x40_2.54", "PinHeader_2x20_2.54", "TestPoint_0.5", "TestPoint_3"])];

describe("land patterns", () => {
  it("follows the IPC equations for an 0805 chip", () => {
    const lp = landPattern({ span: [1.8, 2.2], termination: [0.25, 0.75], width: [1.05, 1.45] }, FILLETS.chip);
    // Z = 1.8 + 0.7 + √(0.4² + 0.05² + 0.025²) ≈ 2.90; X = 1.05 + √(0.4² + …) ≈ 1.45
    expect(lp.z).toBeCloseTo(2.9, 2);
    expect(lp.padWidth).toBeCloseTo(1.45, 2);
    expect(lp.g).toBeCloseTo(0.6, 2);
    expect(lp.padLength).toBeCloseTo(1.15, 2);
    expect(lp.padCenter).toBeCloseTo(0.875, 3);
  });

  it("keeps a minimum gap and caps the width when asked", () => {
    const lp = landPattern({ span: [2.9, 3.1], termination: [0.3, 0.5], width: [0.18, 0.3] }, FILLETS.noLead, { minGap: 2.2, maxWidth: 0.28 });
    expect(lp.g).toBeGreaterThanOrEqual(2.2);
    expect(lp.padWidth).toBeLessThanOrEqual(0.3);
  });
});

describe("the footprint library", () => {
  it("builds every name it lists, with pads inside the courtyard", () => {
    for (const name of every) {
      const fp = findFootprint(name);
      expect(fp, name).not.toBeNull();
      for (const p of fp!.pads) {
        expect(p.x - p.width / 2, `${name} pad ${p.number}`).toBeGreaterThanOrEqual(fp!.courtyard.minX - 1e-9);
        expect(p.x + p.width / 2, `${name} pad ${p.number}`).toBeLessThanOrEqual(fp!.courtyard.maxX + 1e-9);
        expect(p.y - p.height / 2, `${name} pad ${p.number}`).toBeGreaterThanOrEqual(fp!.courtyard.minY - 1e-9);
        expect(p.y + p.height / 2, `${name} pad ${p.number}`).toBeLessThanOrEqual(fp!.courtyard.maxY + 1e-9);
      }
    }
  });

  it("keeps every pad at least the default 0.2mm clearance from its neighbors", () => {
    for (const name of every) {
      const fp = findFootprint(name)!;
      const shapes = fp.pads.map((p) =>
        padShape({ x: p.x, y: p.y, width: p.width, height: p.height, rotation: 0, shape: p.shape, cornerRadius: p.shape === "roundrect" ? Math.min(0.25, (p.cornerRatio ?? 0.25) * Math.min(p.width, p.height)) : 0 }),
      );
      for (let i = 0; i < shapes.length; i++) {
        for (let j = i + 1; j < shapes.length; j++) {
          expect(shapeDistance(shapes[i]!, shapes[j]!), `${name} pads ${fp.pads[i]!.number} and ${fp.pads[j]!.number}`).toBeGreaterThanOrEqual(0.2 - 1e-6);
        }
      }
    }
  });

  it("numbers pins as the packages do: pin 1 top left, counterclockwise", () => {
    const soic = findFootprint("SOIC-8")!;
    expect(soic.pads.map((p) => p.number)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    const p = Object.fromEntries(soic.pads.map((x) => [x.number, x]));
    expect(p["1"]!.x).toBeLessThan(0);
    expect(p["1"]!.y).toBeCloseTo(1.905, 3);
    expect(p["4"]!.y).toBeCloseTo(-1.905, 3);
    expect(p["5"]!.x).toBeGreaterThan(0);
    expect(p["5"]!.y).toBeCloseTo(-1.905, 3);
    expect(p["8"]!.y).toBeCloseTo(1.905, 3);
    expect(p["1"]!.y - p["2"]!.y).toBeCloseTo(1.27, 6);

    const tssop = findFootprint("TSSOP-20")!;
    expect(tssop.pads[0]!.y - tssop.pads[1]!.y).toBeCloseTo(0.65, 6);

    const qfn = findFootprint("QFN-32")!;
    expect(qfn.pads).toHaveLength(33);
    expect(qfn.pinAliases?.EP).toBe("33");
    const q = Object.fromEntries(qfn.pads.map((x) => [x.number, x]));
    expect(q["1"]!.x).toBeLessThan(0);
    expect(q["9"]!.y).toBeLessThan(0);
    expect(q["17"]!.x).toBeGreaterThan(0);
    expect(q["25"]!.y).toBeGreaterThan(0);
    expect(q["33"]!.x).toBe(0);

    const sot = findFootprint("SOT-23")!;
    expect(sot.pads.map((x) => x.number).sort()).toEqual(["1", "2", "3"]);
    expect(Object.fromEntries(sot.pads.map((x) => [x.number, x]))["3"]!.y).toBe(0);
    const sot5 = findFootprint("SOT-23-5")!;
    expect(sot5.pads).toHaveLength(5);
  });

  it("makes headers through-hole with a square pin 1", () => {
    const h = findFootprint("PinHeader_2x05_2.54")!;
    expect(h.pads).toHaveLength(10);
    expect(h.throughHole).toBe(true);
    expect(h.pads[0]!.shape).toBe("rect");
    expect(h.pads[1]!.shape).toBe("circle");
    expect(h.pads.every((p) => p.drill === 1)).toBe(true);
    expect(h.pads[1]!.x - h.pads[0]!.x).toBeCloseTo(2.54, 6);
    expect(findFootprint("PinHeader_1x4_2.54")!.name).toBe("PinHeader_1x04_2.54");
  });

  it("makes plain mounting holes without copper", () => {
    const m3 = findFootprint("MountingHole_M3")!;
    expect(m3.pads[0]!.npth).toBe(true);
    expect(m3.pads[0]!.drill).toBe(3.2);
    expect(findFootprint("MountingHole_M3_Pad")!.pads[0]!.plated).toBe(true);
  });

  it("names LED pins: 1 the cathode, 2 the anode", () => {
    expect(findFootprint("LED_0805")!.pinNames).toEqual({ "1": "K", "2": "A" });
  });

  it("answers unknown names with null and suggests close ones", () => {
    expect(findFootprint("R_0805x")).toBeNull();
    expect(findFootprint("QFN-48")).toBeNull();
    expect(closeFootprints("R_805")).toContain("R_0805");
    expect(closeFootprints("SOIC8")).toContain("SOIC-8");
  });

  it("lists every family with examples", () => {
    for (const f of FAMILIES) for (const e of f.examples) expect(findFootprint(e), e).not.toBeNull();
  });
});
