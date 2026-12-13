import { describe, expect, it } from "vitest";
import { paramValues, parseParams, writeParamValues } from "../params.js";

describe("params.json", () => {
  it("reads specs and bare values", () => {
    const params = parseParams('{ "width": { "value": 40, "min": 10, "unit": "mm" }, "vents": true }');
    expect(params).toEqual({ width: { value: 40, min: 10, unit: "mm" }, vents: { value: true } });
    expect(paramValues(params)).toEqual({ width: 40, vents: true });
    expect(paramValues(params, { width: 50 })).toEqual({ width: 50, vents: true });
    expect(parseParams("")).toEqual({});
  });

  it("writes new values and keeps everything else", () => {
    const text = '{\n  "width": { "value": 40, "min": 10, "label": "Width" },\n  "vents": true\n}\n';
    const next = writeParamValues(text, { width: 52.5, vents: false });
    expect(JSON.parse(next)).toEqual({ width: { value: 52.5, min: 10, label: "Width" }, vents: false });
    expect(next.endsWith("}\n")).toBe(true);
    expect(Object.keys(JSON.parse(next))).toEqual(["width", "vents"]);
  });
});
