import { describe, expect, it } from "vitest";
import { pickedPart } from "../selection";

describe("what a message says is picked on a board", () => {
  const parts = [{ ref: "R3", value: "10k" }, { ref: "J1" }];

  it("names a component with its value, and a net by its name", () => {
    expect(pickedPart({ kind: "part", ref: "R3" }, parts)).toEqual({ kind: "component", id: "R3", label: "R3, 10k" });
    expect(pickedPart({ kind: "part", ref: "J1" }, parts)).toEqual({ kind: "component", id: "J1", label: "J1" });
    expect(pickedPart({ kind: "net", net: "GND" }, parts)).toEqual({ kind: "net", id: "GND", label: "GND" });
  });
});
