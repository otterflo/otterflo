import { build, samples, type Netlist } from "@otterflo/pcb";
import { describe, expect, it } from "vitest";
import { bomCsv, bomTable, notPopulated } from "../bom";

const part = (ref: string, footprint: string, value?: string, mpn?: string, dnp = false): Netlist["parts"][number] => ({ ref, footprint, value, mpn, dnp, pins: [] });

describe("the BOM view's rows", () => {
  it("groups by value, footprint and MPN, references folded into ranges", () => {
    const netlist: Netlist = {
      parts: [
        part("R1", "R_0603", "10k", "RC0603-10K"),
        part("R2", "R_0603", "10k", "RC0603-10K"),
        part("R3", "R_0603", "10k", "RC0603-10K"),
        part("R5", "R_0603", "10k", "RC0603-10K"),
        part("R4", "R_0805", "10k", "RC0805-10K"),
        part("C1", "C_0603", "100nF"),
        part("H1", "MountingHole_M3", undefined, undefined, true),
      ],
      nets: [],
    };
    const rows = bomTable(netlist);
    expect(rows.map((r) => [r.refsLabel, r.quantity, r.value, r.footprint])).toEqual([
      ["C1", 1, "100nF", "C_0603"],
      ["R1–R3, R5", 4, "10k", "R_0603"],
      ["R4", 1, "10k", "R_0805"],
    ]);
    expect(notPopulated(netlist)).toEqual(["H1"]);
  });

  it("copies as CSV, quoting what needs it", () => {
    const csv = bomCsv([{ key: "1", refs: ["J1"], refsLabel: "J1", quantity: 1, value: 'Header, 4 pins "keyed"', footprint: "PinHeader_1x04_2.54", mpn: "", description: "" }]);
    expect(csv).toBe('References,Quantity,Value,Footprint,MPN,Description\nJ1,1,"Header, 4 pins ""keyed""",PinHeader_1x04_2.54,,\n');
  });

  it("lists the sensor sample's parts to buy, holes and test points left off", () => {
    const { netlist } = build(samples.sensor.files);
    const rows = bomTable(netlist);
    expect(rows.reduce((n, r) => n + r.quantity, 0)).toBe(netlist.parts.filter((p) => !p.dnp).length);
    expect(rows.find((r) => r.refs.includes("R1"))!.refsLabel).toBe("R1, R2");
    expect(notPopulated(netlist)).toEqual(expect.arrayContaining(["H1", "H2", "H3", "H4"]));
  });
});
