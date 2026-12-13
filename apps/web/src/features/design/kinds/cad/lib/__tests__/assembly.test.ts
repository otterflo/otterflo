import { describe, expect, it } from "vitest";
import { assemblyKeys, assemblyTree, namePath, partLabel } from "../assembly";

describe("assemblyTree", () => {
  it("groups names with a slash into an assembly, in the model's order", () => {
    const tree = assemblyTree(["Enclosure/Base", "Enclosure/Lid", "Gasket"]);
    expect(tree).toEqual([
      {
        kind: "assembly",
        key: "assembly:Enclosure",
        path: "Enclosure",
        label: "Enclosure",
        parts: ["Enclosure/Base", "Enclosure/Lid"],
        children: [
          { kind: "part", key: "part:Enclosure/Base", name: "Enclosure/Base", label: "Base" },
          { kind: "part", key: "part:Enclosure/Lid", name: "Enclosure/Lid", label: "Lid" },
        ],
      },
      { kind: "part", key: "part:Gasket", name: "Gasket", label: "Gasket" },
    ]);
  });

  it("nests assemblies and counts every part under each", () => {
    const tree = assemblyTree(["Robot/Arm/Upper", "Robot/Base", "Robot/Arm/Wrist"]);
    expect(tree).toHaveLength(1);
    const robot = tree[0]!;
    if (robot.kind !== "assembly") throw new Error("expected an assembly");
    expect(robot.parts).toEqual(["Robot/Arm/Upper", "Robot/Base", "Robot/Arm/Wrist"]);
    expect(robot.children.map((child) => child.key)).toEqual(["assembly:Robot/Arm", "part:Robot/Base"]);
    const arm = robot.children[0]!;
    if (arm.kind !== "assembly") throw new Error("expected an assembly");
    expect(arm.parts).toEqual(["Robot/Arm/Upper", "Robot/Arm/Wrist"]);
    expect(assemblyKeys(tree)).toEqual(["assembly:Robot", "assembly:Robot/Arm"]);
  });

  it("keeps an assembly where its first part is, between loose parts", () => {
    const tree = assemblyTree(["Plate", "Fasteners/M3 screw", "Shim", "Fasteners/M3 nut"]);
    expect(tree.map((node) => node.key)).toEqual(["part:Plate", "assembly:Fasteners", "part:Shim"]);
  });

  it("trims spaces and drops empty pieces of a path", () => {
    expect(namePath(" Enclosure / Lid ")).toEqual(["Enclosure", "Lid"]);
    expect(namePath("Enclosure//Lid/")).toEqual(["Enclosure", "Lid"]);
    expect(partLabel("Enclosure/Lid")).toBe("Lid");
    expect(partLabel("Model")).toBe("Model");
  });
});
