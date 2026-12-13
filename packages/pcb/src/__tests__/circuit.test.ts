import { describe, expect, it } from "vitest";
import { CircuitError, createCircuit, isPowerName } from "../circuit.js";

function netlistOf(fn: (pcb: ReturnType<typeof createCircuit>["pcb"]) => void) {
  const { pcb, finish } = createCircuit();
  fn(pcb);
  return finish();
}

describe("the circuit API", () => {
  it("builds parts, nets and connections", () => {
    const { netlist, checks } = netlistOf((pcb) => {
      const U1 = pcb.part({ ref: "U1", footprint: "SOIC-8", value: "NE555", pins: { 1: "GND", 8: "VCC", 3: "OUT" } });
      const R1 = pcb.part({ ref: "R1", footprint: "R_0805", value: "1k" });
      const D1 = pcb.part({ ref: "D1", footprint: "LED_0805" });
      pcb.net("VCC", [U1.pin("VCC")]).connect(R1.pin(1));
      pcb.connect(U1.pin("OUT"), R1.pin(2));
      pcb.net("GND", [U1.pins.GND!, D1.pin("K")]);
    });
    expect(checks).toEqual([]);
    expect(netlist.parts.map((p) => p.ref)).toEqual(["U1", "R1", "D1"]);
    const nets = Object.fromEntries(netlist.nets.map((n) => [n.name, n]));
    expect(nets.VCC!.power).toBe(true);
    expect(nets.VCC!.pins).toEqual([
      { ref: "U1", pin: "8" },
      { ref: "R1", pin: "1" },
    ]);
    expect(nets.GND!.pins).toHaveLength(2);
    expect(nets["Net-U1-3"]!.pins).toEqual([
      { ref: "U1", pin: "3" },
      { ref: "R1", pin: "2" },
    ]);
    const u1 = netlist.parts[0]!;
    expect(u1.pins.find((p) => p.number === "8")).toEqual({ number: "8", name: "VCC", net: "VCC" });
    expect(u1.pins.find((p) => p.number === "2")!.net).toBeNull();
  });

  it("names a connected group after the net it joins", () => {
    const { netlist } = netlistOf((pcb) => {
      const R1 = pcb.part({ ref: "R1", footprint: "R_0805" });
      const R2 = pcb.part({ ref: "R2", footprint: "R_0805" });
      pcb.connect(R1.pin(2), R2.pin(1));
      pcb.net("MID", [R2.pin(1)]);
      pcb.connect("GND", R1.pin(1), R2.pin(2));
    });
    expect(netlist.nets.map((n) => n.name).sort()).toEqual(["GND", "MID"]);
  });

  it("numbers parts it isn't given a reference for", () => {
    const { netlist } = netlistOf((pcb) => {
      pcb.part({ ref: "R1", footprint: "R_0805" });
      pcb.part({ footprint: "R_0603" });
      pcb.part({ footprint: "SOIC-8" });
      pcb.part({ footprint: "LED_0603" });
      pcb.part({ footprint: "PinHeader_1x02_2.54" });
      pcb.part({ footprint: "TestPoint" });
    });
    expect(netlist.parts.map((p) => p.ref)).toEqual(["R1", "R2", "U1", "D1", "J1", "TP1"]);
  });

  it("lists the part's pins when a pin doesn't exist", () => {
    const { pcb } = createCircuit();
    const R1 = pcb.part({ ref: "R1", footprint: "R_0805" });
    expect(() => R1.pin(3)).toThrow('R1 has no pin "3". Its pins: 1, 2');
    const U1 = pcb.part({ ref: "U1", footprint: "SOT-23", pins: { 1: "G", 2: "S", 3: "D" } });
    expect(() => U1.pin("VDD")).toThrow('U1 has no pin "VDD". Its pins: 1 G, 2 S, 3 D');
    expect(U1.pin("d").number).toBe("3");
  });

  it("lists close names for an unknown footprint", () => {
    const { pcb } = createCircuit();
    expect(() => pcb.part({ ref: "R1", footprint: "R0805" })).toThrow(/Unknown footprint "R0805" for R1\. Close names: .*R_0805/);
    expect(() => pcb.part({ ref: "U1", footprint: "SOIC8" })).toThrow(/SOIC-8/);
  });

  it("refuses unknown options, duplicate references and pins the footprint doesn't have", () => {
    const { pcb } = createCircuit();
    expect(() => pcb.part({ ref: "R1", footprint: "R_0805", resistance: "1k" } as never)).toThrow('unknown option "resistance". Allowed: ref, footprint');
    pcb.part({ ref: "R1", footprint: "R_0805" });
    expect(() => pcb.part({ ref: "R1", footprint: "R_0805" })).toThrow("there is already a part R1");
    expect(() => pcb.part({ ref: "R2", footprint: "R_0805", pins: { 3: "X" } })).toThrow("pins names pin 3, but R_0805 has pins 1, 2");
    expect(() => pcb.connect(pcb.part({ ref: "R3", footprint: "R_0805" }) as never, "GND")).toThrow("got the part R3, not one of its pins");
  });

  it("finds repeated pin names with pinsNamed and refuses pin() for them", () => {
    const { pcb, finish } = createCircuit();
    const U1 = pcb.part({ ref: "U1", footprint: "QFN-16", pins: { 4: "GND", 12: "GND", 17: "GND" } });
    expect(() => U1.pin("GND")).toThrow("U1 has 3 pins named GND (4, 12, 17)");
    expect(U1.pin("EP").number).toBe("17");
    pcb.net("GND", [U1.pinsNamed("GND")]);
    expect(finish().netlist.nets[0]!.pins).toHaveLength(3);
  });

  it("reports a pin on two nets, and a net with one pin", () => {
    const { checks } = netlistOf((pcb) => {
      const R1 = pcb.part({ ref: "R1", footprint: "R_0805" });
      const R2 = pcb.part({ ref: "R2", footprint: "R_0805" });
      pcb.net("A", [R1.pin(1), R2.pin(1)]);
      pcb.net("B", [R1.pin(1), R2.pin(2)]);
      pcb.net("LONELY", [R1.pin(2)]);
    });
    expect(checks.map((c) => c.id).sort()).toEqual(["erc.pin-two-nets", "erc.single-pin-net"]);
    expect(checks.find((c) => c.id === "erc.pin-two-nets")!.message).toContain("Nets A and B are joined");
  });

  it("knows power net names", () => {
    for (const n of ["GND", "VCC", "VDD", "3V3", "+5V", "5V", "VBUS", "AGND", "-12V", "1V8"]) expect(isPowerName(n), n).toBe(true);
    for (const n of ["SDA", "OUT", "LED", "NET1", "VREF_ADC"]) expect(isPowerName(n), n).toBe(false);
  });

  it("throws CircuitError", () => {
    const { pcb } = createCircuit();
    expect(() => pcb.part({} as never)).toThrow(CircuitError);
  });
});
