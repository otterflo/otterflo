import type { BuildError, ParamSpec, ParamsFile } from "./types.js";

/*
 * params.json: named parameters with their ranges, which the Model view turns into fields and
 * the model reads as plain values (`params.width`). A bare value (`"width": 80`) counts as
 * `{ "value": 80 }`.
 */

export class ParamsError extends Error {
  readonly error: BuildError;
  constructor(error: BuildError) {
    super(error.message);
    this.error = error;
  }
}

const KEYS = new Set(["value", "min", "max", "step", "unit", "label", "options"]);

/** Where JSON text first goes wrong (engines' messages don't always say), as an offset. */
function jsonErrorAt(text: string): number {
  let i = 0;
  const fail = (): never => {
    throw i;
  };
  const space = () => {
    while (i < text.length && " \t\r\n".includes(text[i]!)) i++;
  };
  const literal = (word: string) => {
    if (text.startsWith(word, i)) i += word.length;
    else fail();
  };
  const string = () => {
    if (text[i] !== '"') fail();
    i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === "\\") i++;
      else if (text.charCodeAt(i) < 0x20) fail();
      i++;
    }
    if (text[i] !== '"') fail();
    i++;
  };
  const value = (): void => {
    space();
    const c = text[i];
    if (c === "{") {
      i++;
      space();
      if (text[i] === "}") {
        i++;
        return;
      }
      for (;;) {
        space();
        string();
        space();
        if (text[i] !== ":") fail();
        i++;
        value();
        space();
        if (text[i] === ",") i++;
        else if (text[i] === "}") {
          i++;
          return;
        } else fail();
      }
    } else if (c === "[") {
      i++;
      space();
      if (text[i] === "]") {
        i++;
        return;
      }
      for (;;) {
        value();
        space();
        if (text[i] === ",") i++;
        else if (text[i] === "]") {
          i++;
          return;
        } else fail();
      }
    } else if (c === '"') string();
    else if (c === "t") literal("true");
    else if (c === "f") literal("false");
    else if (c === "n") literal("null");
    else {
      const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i));
      if (!m) fail();
      i += m![0].length;
    }
  };
  try {
    value();
    space();
    if (i < text.length) fail();
  } catch (at) {
    if (typeof at === "number") return at;
    throw at;
  }
  return -1;
}

function position(text: string): { line?: number; column?: number } {
  const offset = jsonErrorAt(text);
  if (offset < 0) return {};
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      last = i;
    }
  }
  return { line, column: offset - last };
}

/** Reads params.json. Empty or missing text is no parameters. */
export function parseParams(text: string | undefined): ParamsFile {
  if (!text || !text.trim()) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    const at = position(text);
    const message = at.line ? `params.json isn't valid JSON at line ${at.line}, column ${at.column}.` : `params.json isn't valid JSON: ${(err as Error).message}`;
    throw new ParamsError({ message, file: "params.json", ...at });
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ParamsError({ message: 'params.json must be an object of named parameters, such as { "width": { "value": 40 } }.', file: "params.json" });
  }
  const out: ParamsFile = {};
  for (const [name, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof entry === "number" || typeof entry === "boolean" || typeof entry === "string") {
      out[name] = { value: entry };
      continue;
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new ParamsError({ message: `params.json: "${name}" must be a value or { "value": … }.`, file: "params.json" });
    }
    const spec = entry as Record<string, unknown>;
    for (const key of Object.keys(spec)) {
      if (!KEYS.has(key)) {
        throw new ParamsError({ message: `params.json: "${name}" has an unknown field "${key}". Allowed: ${[...KEYS].join(", ")}.`, file: "params.json" });
      }
    }
    const value = spec.value;
    if (typeof value !== "number" && typeof value !== "boolean" && typeof value !== "string") {
      throw new ParamsError({ message: `params.json: "${name}" needs a "value" (a number, true or false, or text).`, file: "params.json" });
    }
    for (const key of ["min", "max", "step"] as const) {
      if (spec[key] !== undefined && (typeof spec[key] !== "number" || !Number.isFinite(spec[key]))) {
        throw new ParamsError({ message: `params.json: "${name}".${key} must be a number.`, file: "params.json" });
      }
    }
    if (spec.unit !== undefined && spec.unit !== "mm" && spec.unit !== "deg" && spec.unit !== "") {
      throw new ParamsError({ message: `params.json: "${name}".unit must be "mm", "deg" or "".`, file: "params.json" });
    }
    if (spec.options !== undefined && (!Array.isArray(spec.options) || !spec.options.every((o) => typeof o === "string" || typeof o === "number"))) {
      throw new ParamsError({ message: `params.json: "${name}".options must be a list of numbers or text.`, file: "params.json" });
    }
    out[name] = spec as ParamSpec;
  }
  return out;
}

/** The plain values a model receives as `params`. */
export function paramValues(params: ParamsFile, overrides?: Record<string, number | boolean | string>): Record<string, number | boolean | string> {
  const values: Record<string, number | boolean | string> = {};
  for (const [name, spec] of Object.entries(params)) values[name] = spec.value;
  if (overrides) Object.assign(values, overrides);
  return values;
}

/** params.json's text with new values, every other field and the order kept. */
export function writeParamValues(text: string | undefined, values: Record<string, number | boolean | string>): string {
  const params = parseParams(text);
  const raw = text && text.trim() ? (JSON.parse(text) as Record<string, unknown>) : {};
  for (const [name, value] of Object.entries(values)) {
    const entry = raw[name];
    if (entry && typeof entry === "object" && !Array.isArray(entry)) (entry as Record<string, unknown>).value = value;
    else if (name in params || entry !== undefined) raw[name] = value;
    else raw[name] = { value };
  }
  return `${JSON.stringify(raw, null, 2)}\n`;
}
