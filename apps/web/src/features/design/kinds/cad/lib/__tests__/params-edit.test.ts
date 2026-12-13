import { describe, expect, it, vi } from "vitest";
import {
  applyParamEdit,
  clampParam,
  formatParam,
  paramKind,
  paramLabel,
  paramStep,
  ParamsWriter,
  parseNumberField,
  readParams,
  scrubValue,
} from "../params-edit";

const PARAMS = `{
  "width": { "value": 86, "min": 40, "max": 200, "step": 1, "unit": "mm", "label": "Length" },
  "wall": { "value": 2, "min": 1, "max": 5, "step": 0.2, "unit": "mm" },
  "vents": { "value": true },
  "layout": { "value": "assembled", "options": ["assembled", "print"] },
  "angle": 30
}
`;

describe("params fields", () => {
  it("reads params.json into fields of the right kind and label", () => {
    const params = readParams(PARAMS);
    expect(Object.keys(params)).toEqual(["width", "wall", "vents", "layout", "angle"]);
    expect(paramKind(params.width!)).toBe("number");
    expect(paramKind(params.vents!)).toBe("boolean");
    expect(paramKind(params.layout!)).toBe("option");
    expect(paramLabel("width", params.width!)).toBe("Length");
    expect(paramLabel("cornerRadius", { value: 4 })).toBe("Corner radius");
    expect(paramLabel("min_wall", { value: 1 })).toBe("Min wall");
  });

  it("has no fields for params.json that doesn't parse", () => {
    expect(readParams("{ nope")).toEqual({});
    expect(readParams("")).toEqual({});
  });

  it("shows millimeters with two decimals and other numbers with the step's", () => {
    const params = readParams(PARAMS);
    expect(formatParam(params.width!, 86)).toBe("86.00");
    expect(formatParam(params.wall!, 2.4)).toBe("2.40");
    expect(formatParam({ value: 30, step: 0.5, unit: "deg" }, 30)).toBe("30.0");
  });

  it("clamps to min and max and keeps a drag off floating-point dust", () => {
    const wall = readParams(PARAMS).wall!;
    expect(clampParam(wall, 9)).toBe(5);
    expect(clampParam(wall, 0.2)).toBe(1);
    expect(clampParam(wall, 0.1 + 0.2 + 2)).toBe(2.3);
  });

  it("scrubs one step per four pixels, ten with Shift, a tenth with Alt", () => {
    const width = readParams(PARAMS).width!;
    expect(scrubValue(width, 86, 3)).toBe(86);
    expect(scrubValue(width, 86, 8)).toBe(88);
    expect(scrubValue(width, 86, -12)).toBe(83);
    expect(scrubValue(width, 86, 8, { shift: true })).toBe(106);
    expect(scrubValue(width, 86, 8, { alt: true })).toBe(86.2);
    expect(scrubValue(width, 86, 4000)).toBe(200);
  });

  it("works out a step from the range when params.json has none", () => {
    expect(paramStep({ value: 50, min: 0, max: 100 })).toBe(1);
    expect(paramStep({ value: 2, min: 0, max: 5 })).toBe(0.01);
    expect(paramStep({ value: 3 })).toBe(0.1);
    expect(paramStep({ value: 30 })).toBe(1);
  });

  it("reads typed numbers, with a comma or a unit, and refuses words", () => {
    const width = readParams(PARAMS).width!;
    expect(parseNumberField(width, "92.5 mm")).toBe(92.5);
    expect(parseNumberField(width, "92,5")).toBe(92.5);
    expect(parseNumberField(width, "1000")).toBe(200);
    expect(parseNumberField(width, "wide")).toBeNull();
  });

  it("changes one value in params.json and keeps every other field and the order", () => {
    const next = applyParamEdit(PARAMS, "wall", 2.4);
    const parsed = JSON.parse(next) as Record<string, { value: unknown; step?: number }>;
    expect(Object.keys(parsed)).toEqual(["width", "wall", "vents", "layout", "angle"]);
    expect(parsed.wall).toEqual({ value: 2.4, min: 1, max: 5, step: 0.2, unit: "mm" });
    expect(parsed.angle).toBe(30);
    expect(JSON.parse(applyParamEdit(next, "angle", 45)).angle).toBe(45);
    expect(JSON.parse(applyParamEdit(next, "vents", false)).vents).toEqual({ value: false });
  });
});

describe("ParamsWriter", () => {
  it("saves once, a moment after the last edit, with the newest text", async () => {
    vi.useFakeTimers();
    try {
      const save = vi.fn(async (_text: string) => {});
      const writer = new ParamsWriter(save, 500);
      writer.edit("a");
      vi.advanceTimersByTime(300);
      writer.edit("b");
      vi.advanceTimersByTime(300);
      writer.edit("c");
      expect(writer.pending).toBe("c");
      expect(save).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(500);
      expect(save).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledWith("c");
      expect(writer.pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves at once on flush, and nothing on a flush with nothing waiting", async () => {
    vi.useFakeTimers();
    try {
      const save = vi.fn(async (_text: string) => {});
      const writer = new ParamsWriter(save, 500);
      writer.edit("x");
      await writer.flush();
      expect(save).toHaveBeenCalledWith("x");
      await writer.flush();
      expect(save).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(save).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves in order, one after another, and reports a failed save", async () => {
    vi.useFakeTimers();
    try {
      const order: string[] = [];
      const onError = vi.fn();
      let fail = true;
      const writer = new ParamsWriter(
        async (text) => {
          await Promise.resolve();
          if (fail) {
            fail = false;
            throw new Error("conflict");
          }
          order.push(text);
        },
        500,
        undefined,
        onError,
      );
      writer.edit("1");
      void writer.flush();
      writer.edit("2");
      await writer.flush();
      expect(onError).toHaveBeenCalledTimes(1);
      expect(order).toEqual(["2"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops what's waiting on cancel", async () => {
    vi.useFakeTimers();
    try {
      const save = vi.fn(async (_text: string) => {});
      const writer = new ParamsWriter(save, 500);
      writer.edit("x");
      writer.cancel();
      await vi.advanceTimersByTimeAsync(1000);
      expect(save).not.toHaveBeenCalled();
      expect(writer.pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
