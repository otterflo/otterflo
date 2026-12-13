import { parse, type Node } from "acorn";
import type { BuildError } from "./types.js";

/*
 * model.js is an ES module with no imports whose default export is the model. Inside the sandbox
 * (or the CLI) it becomes a function with `new Function`: the export is rewritten in place, so
 * every line keeps its number, and errors point at model.js's own lines and columns.
 */

export type ModelModule = (console: Pick<Console, "log" | "info" | "warn" | "error" | "debug">) => Promise<unknown>;

// The module's top level runs as an async function, so it may await (a module can).
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => ModelModule;

const PREFIX = '"use strict";let __model__;';
const FILE = "model.js";

export class ModelError extends Error {
  readonly error: BuildError;
  constructor(error: BuildError) {
    super(error.message);
    this.error = error;
  }
}

function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

type AnyNode = Node & Record<string, unknown>;

/** Every node in a tree (acorn's, so no walker is needed). */
function* nodes(node: unknown): Generator<AnyNode> {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) yield* nodes(child);
    return;
  }
  const n = node as AnyNode;
  if (typeof n.type === "string") yield n;
  for (const key of Object.keys(n)) {
    if (key === "loc" || key === "start" || key === "end" || key === "type") continue;
    const value = n[key];
    if (value && typeof value === "object") yield* nodes(value);
  }
}

function lineOf(source: string, offset: number): { line: number; column: number } {
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
      last = i;
    }
  }
  return { line, column: offset - last };
}

const NO_IMPORTS = "model.js can't import files or packages: everything it needs comes in as { cad, params }.";

/** Turns model.js's text into a function that runs the module and returns its default export. */
export function compileModel(source: string): ModelModule {
  let program: Node;
  try {
    program = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true });
  } catch (err) {
    const e = err as SyntaxError & { loc?: { line: number; column: number } };
    const message = (e.message || "Syntax error").replace(/\s*\(\d+:\d+\)\s*$/, "");
    throw new ModelError({ message: `Syntax error: ${message}`, file: FILE, line: e.loc?.line, column: e.loc ? e.loc.column + 1 : undefined });
  }

  const edits: { start: number; end: number; text: string }[] = [];
  let returnName: string | null = null;
  let hasDefault = false;

  for (const node of nodes((program as AnyNode).body)) {
    if (node.type === "ImportExpression" || (node.type === "MetaProperty" && (node.meta as AnyNode | undefined)?.name === "import")) {
      throw new ModelError({ message: NO_IMPORTS, file: FILE, ...lineOf(source, node.start) });
    }
  }

  for (const statement of (program as AnyNode).body as AnyNode[]) {
    if (statement.type === "ImportDeclaration" || statement.type === "ExportAllDeclaration") {
      throw new ModelError({ message: NO_IMPORTS, file: FILE, ...lineOf(source, statement.start) });
    }
    if (statement.type === "ExportDefaultDeclaration") {
      hasDefault = true;
      const declaration = statement.declaration as AnyNode;
      const keyword = source.slice(statement.start, declaration.start);
      const id = declaration.id as AnyNode | null | undefined;
      if ((declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") && id) {
        // `export default function model() {}`: keep the declaration (it's hoisted), return its name.
        edits.push({ start: statement.start, end: declaration.start, text: blank(keyword) });
        returnName = id.name as string;
      } else {
        // Write the assignment over "export default " so columns stay put; if the keyword's first
        // line is too short for it, put it in front, keeping the keyword's line breaks.
        const assign = "__model__=";
        const firstLine = keyword.split("\n")[0]!;
        const text = firstLine.length >= assign.length ? assign + blank(keyword.slice(assign.length)) : assign + blank(keyword);
        edits.push({ start: statement.start, end: declaration.start, text });
        // An anonymous function or class becomes an expression: end it, so a next line in parentheses doesn't call it.
        edits.push({ start: statement.end, end: statement.end, text: ";" });
        returnName = "__model__";
      }
    } else if (statement.type === "ExportNamedDeclaration") {
      if (statement.source) throw new ModelError({ message: NO_IMPORTS, file: FILE, ...lineOf(source, statement.start) });
      const declaration = statement.declaration as AnyNode | null;
      if (declaration) {
        edits.push({ start: statement.start, end: declaration.start, text: blank(source.slice(statement.start, declaration.start)) });
      } else {
        const specifiers = (statement.specifiers as AnyNode[]) ?? [];
        const asDefault = specifiers.find((s) => ((s.exported as AnyNode).name ?? (s.exported as AnyNode).value) === "default");
        if (asDefault) {
          hasDefault = true;
          returnName = (asDefault.local as AnyNode).name as string;
        }
        edits.push({ start: statement.start, end: statement.end, text: blank(source.slice(statement.start, statement.end)) });
      }
    }
  }

  if (!hasDefault || !returnName) {
    throw new ModelError({
      message: "model.js needs a default export: export default function model({ cad, params }) { … }",
      file: FILE,
    });
  }

  let body = "";
  let at = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    body += source.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  body += source.slice(at);
  // A hashbang line can't sit inside a function.
  if (body.startsWith("#!")) body = body.replace(/^#![^\n]*/, (line) => blank(line));

  const code = `${PREFIX}${body}\n;return ${returnName};\n//# sourceURL=${FILE}`;
  try {
    return new AsyncFunction("console", code);
  } catch (err) {
    // acorn accepted it, so this is something only the engine rejects (such as a reserved name).
    throw new ModelError({ message: `Syntax error: ${(err as Error).message}`, file: FILE });
  }
}

let offsets: { line: number; column: number } | null = null;

/** Where the engine puts line 1, column 1 of a compiled body (it wraps the body in a function header). */
function frameOffsets(): { line: number; column: number } {
  if (offsets) return offsets;
  offsets = { line: 0, column: 0 };
  try {
    // Engines wrap an async function's body the same way as a plain one's, so a plain probe tells.
    new Function("console", `${PREFIX}throw new Error("probe")\n//# sourceURL=__otterflo_probe__.js`)();
  } catch (err) {
    const match = /__otterflo_probe__\.js:(\d+):(\d+)/.exec(String((err as Error).stack ?? ""));
    // Engines place the error at "new", just after "throw ".
    if (match) offsets = { line: Number(match[1]) - 1, column: Number(match[2]) - 1 - PREFIX.length - "throw ".length };
  }
  return offsets;
}

/** model.js's line and column for an error thrown while the model ran, from its stack. */
export function locate(err: unknown): { line?: number; column?: number } {
  const stack = err instanceof Error ? String(err.stack ?? "") : "";
  const match = new RegExp(`${FILE.replace(".", "\\.")}:(\\d+):(\\d+)`).exec(stack);
  if (!match) return {};
  const { line: lineOffset, column: columnOffset } = frameOffsets();
  const line = Number(match[1]) - lineOffset;
  let column = Number(match[2]);
  if (line === 1) column -= PREFIX.length + columnOffset;
  if (line < 1) return {};
  return { line, column: Math.max(1, column) };
}
