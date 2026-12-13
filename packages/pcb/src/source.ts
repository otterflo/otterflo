import type { BuildError } from "./types.js";

/*
 * Turns circuit.js (an ES module with `export default function circuit({ pcb, params })` and no
 * imports) into a function, and maps errors back to its lines. It runs wherever the runtime runs:
 * inside the design's sandbox in the browser, or in an agent's sandbox through the CLI. Never in
 * the app's own origin.
 */

export class SourceError extends Error {
  line?: number;
  column?: number;
  constructor(message: string, line?: number, column?: number) {
    super(message);
    this.name = "SourceError";
    this.line = line;
    this.column = column;
  }
}

type Compiled = (module: { default?: unknown }, console: unknown) => void;

const PARAMS = ["__module", "console"];

/** How many lines the engine puts before a `new Function` body (V8: 2), measured once. */
let lineOffset: number | null = null;
function bodyLineOffset(): number {
  if (lineOffset !== null) return lineOffset;
  try {
    new Function(...PARAMS, "throw new Error('probe')\n//# sourceURL=otterflo-probe.js")();
  } catch (e) {
    const m = /otterflo-probe\.js:(\d+)/.exec(String((e as Error).stack));
    lineOffset = m ? Number(m[1]) - 1 : 0;
    return lineOffset;
  }
  return (lineOffset = 0);
}

interface Scan {
  /** Per line: the brackets still open at its end, and whether it ends inside a comment or template. */
  ends: { open: string[]; inBlockComment: boolean }[];
  /** Line and column of each `import` keyword outside strings and comments. */
  imports: { line: number; column: number; dynamic: boolean }[];
  /** Offsets of `export` keywords that start a statement. */
  exports: { index: number; isDefault: boolean; length: number }[];
}

/** A light tokenizer: strings, comments, templates, regular expressions and brackets. */
function scan(code: string): Scan {
  const ends: Scan["ends"] = [];
  const imports: Scan["imports"] = [];
  const exports: Scan["exports"] = [];
  const stack: string[] = [];
  let line = 1;
  let lineStart = 0;
  let lastSignificant = "";
  let i = 0;
  let inBlock = false;
  const n = code.length;
  const endLine = () => {
    ends.push({ open: stack.slice(), inBlockComment: inBlock });
    line++;
    lineStart = i + 1;
  };
  while (i < n) {
    const c = code[i]!;
    if (inBlock) {
      if (c === "*" && code[i + 1] === "/") {
        inBlock = false;
        i += 2;
        continue;
      }
      if (c === "\n") endLine();
      i++;
      continue;
    }
    if (stack[stack.length - 1] === "`") {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === "`") {
        stack.pop();
        lastSignificant = "`";
        i++;
        continue;
      }
      if (c === "$" && code[i + 1] === "{") {
        stack.push("${");
        i += 2;
        continue;
      }
      if (c === "\n") endLine();
      i++;
      continue;
    }
    if (c === "\n") {
      endLine();
      i++;
      continue;
    }
    if (c === "/" && code[i + 1] === "/") {
      while (i < n && code[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && code[i + 1] === "*") {
      inBlock = true;
      i += 2;
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < n && code[i] !== c && code[i] !== "\n") i += code[i] === "\\" ? 2 : 1;
      i++;
      lastSignificant = c;
      continue;
    }
    if (c === "`") {
      stack.push("`");
      i++;
      continue;
    }
    if (c === "/" && (lastSignificant === "" || "(,=:[!&|?{};+-*%<>~^".includes(lastSignificant))) {
      // A regular expression literal.
      i++;
      let inClass = false;
      while (i < n && code[i] !== "\n") {
        if (code[i] === "\\") i += 2;
        else if (code[i] === "[") (inClass = true), i++;
        else if (code[i] === "]") (inClass = false), i++;
        else if (code[i] === "/" && !inClass) break;
        else i++;
      }
      i++;
      while (i < n && /[a-z]/i.test(code[i]!)) i++;
      lastSignificant = "/";
      continue;
    }
    if (c === "(" || c === "[" || c === "{") {
      stack.push(c);
      lastSignificant = c;
      i++;
      continue;
    }
    if (c === ")" || c === "]" || c === "}") {
      const top = stack[stack.length - 1];
      if (c === "}" && top === "${") {
        stack.pop();
        i++;
        continue;
      }
      if ((c === ")" && top === "(") || (c === "]" && top === "[") || (c === "}" && top === "{")) stack.pop();
      lastSignificant = c;
      i++;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < n && /[\w$]/.test(code[j]!)) j++;
      const word = code.slice(i, j);
      const prev = code[i - 1];
      if (prev !== "." && word === "import") {
        let k = j;
        while (k < n && /\s/.test(code[k]!)) k++;
        const next = code[k];
        if (next === "(" || next === ".") {
          if (next === "(") imports.push({ line, column: i - lineStart + 1, dynamic: true });
        } else imports.push({ line, column: i - lineStart + 1, dynamic: false });
      }
      if (prev !== "." && word === "export" && stack.length === 0) {
        let k = j;
        while (k < n && /[ \t]/.test(code[k]!)) k++;
        const isDefault = code.slice(k, k + 7) === "default" && !/[\w$]/.test(code[k + 7] ?? "");
        exports.push({ index: i, isDefault, length: isDefault ? k + 7 - i : j - i });
      }
      lastSignificant = word === "return" || word === "typeof" || word === "case" ? "(" : "a";
      i = j;
      continue;
    }
    if (!/\s/.test(c)) lastSignificant = c;
    i++;
  }
  ends.push({ open: stack.slice(), inBlockComment: inBlock });
  return { ends, imports, exports };
}

/** Rewrites the module's exports, keeping every line where it was. */
function rewrite(code: string, s: Scan): { text: string; hasDefault: boolean } {
  let out = code;
  let hasDefault = false;
  for (const e of [...s.exports].reverse()) {
    const replacement = e.isDefault ? "__module.default =" : "";
    if (e.isDefault) hasDefault = true;
    out = out.slice(0, e.index) + replacement + out.slice(e.index + e.length);
  }
  return { text: out, hasDefault };
}

function closers(open: string[]): string {
  return open
    .slice()
    .reverse()
    .map((b) => (b === "(" ? ")" : b === "[" ? "]" : b === "{" ? "}" : b === "${" ? "}`" : b === "`" ? "`" : ""))
    .join("");
}

function compiles(text: string): boolean {
  try {
    new Function(...PARAMS, text);
    return true;
  } catch {
    return false;
  }
}

/** The first line at which the code can no longer be completed into something that compiles. */
function locateSyntaxError(code: string): number | undefined {
  const lines = code.split("\n");
  if (lines.length > 4000) return undefined;
  const s = scan(code);
  for (let l = 0; l < lines.length; l++) {
    const end = s.ends[l];
    if (!end) break;
    const prefix = lines.slice(0, l + 1).join("\n");
    const tail = (end.inBlockComment ? "*/" : "") + "\n";
    const close = closers(end.open);
    const variants = [tail + close, tail + " 0" + close, tail + " 0;" + close, tail + "{}" + close];
    const rw = rewrite(prefix, scan(prefix)).text;
    if (!variants.some((v) => compiles(rw + v))) return l + 1;
  }
  return undefined;
}

/** The line and column in circuit.js an error was thrown from, if its stack says. */
export function errorPosition(e: unknown, file = "circuit.js"): { line?: number; column?: number } {
  const stack = String((e as Error)?.stack ?? "");
  const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`${escaped}:(\\d+):(\\d+)`).exec(stack);
  if (!m) return {};
  return { line: Number(m[1]) - bodyLineOffset(), column: Number(m[2]) };
}

/** Compiles a module's text into its default export. Throws a SourceError with the line. */
export function compileModule(code: string, file = "circuit.js", consoleShim: unknown = console): unknown {
  if (typeof code !== "string") throw new SourceError(`${file} is missing`);
  const s = scan(code);
  const imp = s.imports[0];
  if (imp) {
    throw new SourceError(
      `${file} can't import other files or packages (line ${imp.line}): everything it needs comes in as { pcb, params }. Remove the import${imp.dynamic ? "()" : ""}.`,
      imp.line,
      imp.column,
    );
  }
  const { text, hasDefault } = rewrite(code, s);
  if (!hasDefault) throw new SourceError(`${file} needs \`export default function circuit({ pcb, params }) { … }\``);
  let fn: Compiled;
  try {
    fn = new Function(...PARAMS, `${text}\n//# sourceURL=${file}`) as Compiled;
  } catch (e) {
    const err = e as Error & { lineNumber?: number; columnNumber?: number };
    let line: number | undefined;
    let column: number | undefined;
    if (typeof err.lineNumber === "number") {
      line = err.lineNumber - bodyLineOffset();
      column = err.columnNumber;
    }
    if (line === undefined || line < 1) line = locateSyntaxError(code);
    throw new SourceError(`${err.name === "SyntaxError" ? "Syntax error" : err.name}: ${err.message}${line ? ` (line ${line})` : ""}`, line, column);
  }
  const module: { default?: unknown } = {};
  try {
    fn(module, consoleShim);
  } catch (e) {
    const pos = errorPosition(e, file);
    throw new SourceError(`${(e as Error)?.message ?? String(e)}${pos.line ? ` (line ${pos.line})` : ""}`, pos.line, pos.column);
  }
  return module.default;
}

export function toBuildError(e: unknown, file = "circuit.js"): BuildError {
  if (e instanceof SourceError) return { file, message: e.message, line: e.line, column: e.column };
  const pos = errorPosition(e, file);
  const message = (e as Error)?.message ?? String(e);
  return { file, message: pos.line ? `${message} (line ${pos.line})` : message, line: pos.line, column: pos.column };
}
