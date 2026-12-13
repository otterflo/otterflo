import { describe, expect, it } from "vitest";
import { evaluate } from "../evaluate.js";

const layout = JSON.stringify({ board: { outline: { width: 20, height: 10 } }, placements: { R1: { x: 10, y: 5 } } });

function errorOf(code: string) {
  const r = evaluate({ "circuit.js": code, "layout.json": layout });
  if (r.ok) throw new Error("expected a build error");
  return r.error;
}

describe("running circuit.js", () => {
  it("reports a syntax error with its line", () => {
    const e = errorOf(`export default function circuit({ pcb }) {
  const R1 = pcb.part({ ref: "R1", footprint: "R_0805" });

  pcb.net("A", [R1.pin(1)];
  pcb.net("B", [R1.pin(2)]);
}
`);
    expect(e.file).toBe("circuit.js");
    expect(e.message).toMatch(/^Syntax error/);
    expect(e.line).toBe(4);
  });

  it("finds an unclosed brace's line", () => {
    const e = errorOf(`export default function circuit({ pcb }) {
  const x = 1;
  if (x) {
    pcb.part({ ref: "R1", footprint: "R_0805" }));
  }
}
`);
    expect(e.line).toBe(4);
  });

  it("reports an error the circuit throws with its line and column", () => {
    const e = errorOf(`export default function circuit({ pcb }) {
  const R1 = pcb.part({ ref: "R1", footprint: "R_0805" });
  const J1 = pcb.part({ ref: "J1", footprint: "PinHeader_1x02_2.54" });

  pcb.net("VCC", [J1.pin(1), R1.pin(1)]);
  pcb.net("GND", [J1.pin(2), R1.pin(3)]);
}
`);
    expect(e.message).toBe('R1 has no pin "3". Its pins: 1, 2 (line 6)');
    expect(e.line).toBe(6);
    expect(e.column).toBeGreaterThan(20);
  });

  it("reports a ReferenceError's line", () => {
    const e = errorOf(`export default function circuit({ pcb }) {

  pcb.part({ ref: "R1", footprint: R_0805 });
}
`);
    expect(e.line).toBe(3);
    expect(e.message).toContain("R_0805");
  });

  it("refuses imports, saying where", () => {
    const e = errorOf(`// A circuit
import { thing } from "somewhere";
export default function circuit({ pcb }) {}
`);
    expect(e.line).toBe(2);
    expect(e.message).toContain("can't import");
    const d = errorOf(`export default function circuit({ pcb }) {
  const m = import("fs");
}
`);
    expect(d.line).toBe(2);
  });

  it("ignores the word import in strings and comments", () => {
    const r = evaluate({
      "circuit.js": `// import nothing
export default function circuit({ pcb }) {
  const note = "import this";
  pcb.part({ ref: "R1", footprint: "R_0805", description: \`import \${note}\` });
}
`,
      "layout.json": layout,
    });
    expect(r.ok).toBe(true);
  });

  it("needs a default export, a function, and no async", () => {
    expect(errorOf("const x = 1;\n").message).toContain("export default function circuit");
    expect(errorOf("export default 42;\n").message).toContain("must be a function");
    expect(errorOf("export default async function circuit() {}\n").message).toContain("must not be async");
  });

  it("passes params and keeps console output in the logs", () => {
    const r = evaluate({
      "circuit.js": `export const VALUE = "10k";
export default function circuit({ pcb, params }) {
  console.log("value", params.value ?? VALUE, { n: 1 });
  pcb.part({ ref: "R1", footprint: "R_0805", value: params.value });
}
`,
      "layout.json": layout,
      "params.json": JSON.stringify({ value: { value: "22k" } }),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.logs).toEqual(['value 22k {"n":1}']);
    expect(r.netlist.parts[0]!.value).toBe("22k");
  });

  it("reports layout.json's JSON mistakes with the line", () => {
    const r = evaluate({ "circuit.js": "export default function circuit() {}\n", "layout.json": '{\n  "board": {\n    "outline": { "width": 10, }\n  }\n}' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.file).toBe("layout.json");
    expect(r.error.line).toBe(3);
  });
});
