import { describe, expect, it } from "vitest";
import { CubeIcon } from "@otterflo/ui/lib/icons";
import { errorPlace, lineRange } from "../code-view";
import { kindRefOf } from "../design-kind";
import { CODE_VIEW, designKind, designKinds, isKindId, kindBasics, registerDesignKind, viewsOf, type DesignKind } from "../registry";
import { fakeRunner, unavailableRunner } from "../runner";
import { errorsOf, evaluateInput } from "../use-build-errors";

const fake = (label: string): DesignKind => ({
  id: "cad",
  label,
  icon: CubeIcon,
  views: [{ id: "model", label: "Model" }],
  sourceFiles: ["model.js", "params.json"],
  starter: (name) => ({ "model.js": `// ${name}\n` }),
  View: () => null,
  exportLabel: "Export",
});

describe("the kinds registry", () => {
  it("registers a kind by its id, the last registration winning (hot reload)", () => {
    expect(isKindId("cad") && isKindId("pcb")).toBe(true);
    expect(isKindId("ui") || isKindId("sheet-metal") || isKindId(null)).toBe(false);
    registerDesignKind(fake("CAD model"));
    registerDesignKind(fake("3D model"));
    expect(designKind("cad")?.label).toBe("3D model");
    expect(designKinds().filter((kind) => kind.id === "cad")).toHaveLength(1);
    expect(designKind("pcb")).toBeNull();
    expect(kindBasics("cad")).toMatchObject({ label: "3D model", short: "CAD", plural: "CAD models" });
    expect(kindBasics("pcb")).toMatchObject({ label: "PCB", short: "PCB", plural: "PCB designs" });
  });

  it("offers the kind's views then Code; an unknown kind, Code alone", () => {
    expect(viewsOf({ views: [{ id: "board", label: "Board" }, { id: "schematic", label: "Schematic" }] }).map((view) => view.label)).toEqual(["Board", "Schematic", "Code"]);
    expect(viewsOf({ views: [{ id: CODE_VIEW, label: "Source" }] }).map((view) => view.label)).toEqual(["Code"]);
    expect(viewsOf(null)).toEqual([{ id: CODE_VIEW, label: "Code" }]);
  });
});

describe("a design's kind, from design.json", () => {
  it("reads HTML designs as ui, and CAD and PCB as theirs", () => {
    expect(kindRefOf(null)).toEqual({ id: "ui" });
    expect(kindRefOf('{ "format": 1, "order": [] }')).toEqual({ id: "ui" });
    expect(kindRefOf("not json")).toEqual({ id: "ui" });
    expect(kindRefOf('{ "kind": "cad", "units": "mm" }')).toEqual({ id: "cad" });
    expect(kindRefOf('{ "kind": "pcb" }')).toEqual({ id: "pcb" });
  });

  it("names a kind this build doesn't know, so it never opens as artboards", () => {
    expect(kindRefOf('{ "kind": "sheet-metal" }')).toEqual({ id: "unknown", name: "sheet-metal" });
  });
});

describe("the Code view's build errors", () => {
  it("reads evaluate's answer: none when it builds, its error when it doesn't", () => {
    expect(errorsOf({ ok: true, parts: [], checks: [], logs: [] })).toEqual([]);
    expect(errorsOf({ ok: false, error: { message: "cad.box takes size, not width", file: "model.js", line: 3, column: 9 }, logs: [] })).toEqual([
      { message: "cad.box takes size, not width", file: "model.js", line: 3, column: 9 },
    ]);
    expect(errorsOf({ ok: false })).toEqual([{ message: "It doesn't build." }]);
    expect(errorsOf(null)).toEqual([]);
  });

  it("sends the kind's sources by name, empty when one isn't there yet", () => {
    expect(evaluateInput({ "model.js": { nodeId: "m", text: "export default…", version: 2 }, "notes.md": { nodeId: "n", text: "#", version: 1 } }, ["model.js", "params.json"])).toEqual({
      files: { "model.js": "export default…", "params.json": "" },
    });
  });

  it("finds a line, and names an error's place", () => {
    const text = "one\ntwo\nthree";
    expect(lineRange(text, 1)).toEqual({ start: 0, end: 3 });
    expect(lineRange(text, 2)).toEqual({ start: 4, end: 7 });
    expect(lineRange(text, 3)).toEqual({ start: 8, end: 13 });
    expect(lineRange(text, 9)).toEqual({ start: 13, end: 13 });
    expect(errorPlace({ message: "x", file: "model.js", line: 12, column: 5 })).toBe("model.js:12:5");
    expect(errorPlace({ message: "x", file: "circuit.js", line: 4 })).toBe("circuit.js:4");
    expect(errorPlace({ message: "x", line: 4 })).toBe("Line 4");
    expect(errorPlace({ message: "Stopped after 20 seconds" })).toBeNull();
  });
});

describe("runners outside the sandbox", () => {
  it("never runs a design's code in the page: the stand-in refuses until the sandbox is wired", async () => {
    await expect(unavailableRunner("cad").run("evaluate", {})).rejects.toThrow(/no sandbox for cad designs/);
  });

  it("runs the gallery's made-up ops", async () => {
    const runner = fakeRunner({ evaluate: (input) => ({ ok: true, input }) });
    await expect(runner.run("evaluate", { files: {} })).resolves.toEqual({ ok: true, input: { files: {} } });
    await expect(runner.run("route", {})).rejects.toThrow('No op "route". Ops: evaluate.');
  });
});
