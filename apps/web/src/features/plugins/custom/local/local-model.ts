/**
 * The "On this computer" form's state and words, kept apart from the screen so they can be tested:
 * the arguments as one line (split like a shell would, quotes kept together), the environment's
 * rows with a secret switch each, the checks the app makes again before it saves, and the Test's
 * line.
 */
import type { LocalProbeResult, LocalServer, LocalServerInput } from "./local-bridge";

export const MAX_NAME = 60;
export const MAX_ENV = 50;

export interface EnvRow {
  /** React's key: stays while the row is edited. */
  key: string;
  name: string;
  value: string;
  secret: boolean;
  /** A secret with a value saved in the keychain: left empty, it keeps that value. */
  saved: boolean;
}

export interface LocalForm {
  name: string;
  command: string;
  /** The arguments as typed: `-y @acme/mcp --region "us east"`. */
  args: string;
  env: EnvRow[];
}

export interface FormProblem {
  /** `name`, `command`, `args`, `env.<index>`. */
  field: string;
  message: string;
}

let rowCount = 0;

export function newEnvRow(partial: Partial<EnvRow> = {}): EnvRow {
  rowCount += 1;
  return { key: `env-${rowCount}`, name: "", value: "", secret: false, saved: false, ...partial };
}

export function emptyForm(): LocalForm {
  return { name: "", command: "", args: "", env: [] };
}

/** The arguments of a line: split on spaces, a quoted part kept as one (`"us east"`, `'a b'`), `\` escaping the next character. */
export function splitArgs(line: string): string[] {
  const args: string[] = [];
  let current = "";
  let started = false;
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quote) {
      if (char === quote) quote = null;
      else if (char === "\\" && quote === '"' && index + 1 < line.length) current += line[++index];
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (char === "\\" && index + 1 < line.length) {
      current += line[++index];
      started = true;
    } else if (/\s/.test(char)) {
      if (started) args.push(current);
      current = "";
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (started) args.push(current);
  return args;
}

/** The arguments as one line again, quoting the ones `splitArgs` would split. */
export function joinArgs(args: readonly string[]): string {
  return args.map((arg) => (arg === "" || /[\s"'\\]/.test(arg) ? `"${arg.replace(/(["\\])/g, "\\$1")}"` : arg)).join(" ");
}

/** A saved server, to edit. */
export function formFromServer(server: LocalServer): LocalForm {
  return {
    name: server.name,
    command: server.command,
    args: joinArgs(server.args),
    env: server.env.map((variable) => newEnvRow({ name: variable.name, value: variable.secret ? "" : (variable.value ?? ""), secret: variable.secret, saved: variable.secret })),
  };
}

/** What the bridge gets: a saved secret left empty is sent without a value, so the app keeps it. */
export function inputFromForm(form: LocalForm, enabled?: boolean): LocalServerInput {
  return {
    name: form.name.trim(),
    command: form.command.trim(),
    args: splitArgs(form.args),
    env: form.env
      .filter((row) => row.name.trim() !== "" || row.value !== "")
      .map((row) => ({ name: row.name.trim(), secret: row.secret, value: row.secret && row.saved && row.value === "" ? null : row.value })),
    ...(enabled === undefined ? {} : { enabled }),
  };
}

/** The name agents see its tools under, as the app makes it: `Acme CRM` → `acme-crm`. */
export function entryName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

/** A full path, on any computer: `/opt/acme/bin/acme-mcp`, `C:\\Tools\\acme.exe`. */
function isAbsolute(path: string): boolean {
  return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The first thing to fix before saving, as the app would say it; null when it can go. The app checks the command is on this computer. */
export function checkForm(form: LocalForm, others: readonly LocalServer[] = [], editingId: string | null = null): FormProblem | null {
  const name = form.name.trim();
  if (!name) return { field: "name", message: "Give it a name." };
  if (name.length > MAX_NAME) return { field: "name", message: `Keep the name to ${MAX_NAME} characters.` };
  const entry = entryName(name);
  if (!entry) return { field: "name", message: "Use at least one letter or digit in the name." };
  if (entry === "otterflo" || entry.startsWith("otterflo-")) return { field: "name", message: "Otterflo’s own tools use that name. Pick another." };
  const taken = others.find((other) => other.id !== editingId && (other.name.trim().toLowerCase() === name.toLowerCase() || entryName(other.name) === entry));
  if (taken) return { field: "name", message: `${taken.name} is already on this computer. Pick another name.` };
  const command = form.command.trim();
  if (!command) return { field: "command", message: "Say which command starts the server." };
  if (/\s/.test(command) && !isAbsolute(command)) return { field: "command", message: "Put only the program here, and its arguments below." };
  const rows = form.env.filter((row) => row.name.trim() !== "" || row.value !== "");
  if (rows.length > MAX_ENV) return { field: "env", message: `Use at most ${MAX_ENV} environment variables.` };
  const seen = new Set<string>();
  for (const [index, row] of form.env.entries()) {
    if (row.name.trim() === "" && row.value === "") continue;
    const variable = row.name.trim();
    if (!ENV_NAME.test(variable)) return { field: `env.${index}`, message: "Names use letters, digits and _, and don’t start with a digit." };
    if (seen.has(variable)) return { field: `env.${index}`, message: `${variable} is set twice.` };
    seen.add(variable);
    if (row.secret && row.value === "" && !row.saved) return { field: `env.${index}`, message: `Give ${variable} a value.` };
  }
  return null;
}

/**
 * The app's `env.<index>` counts only the rows sent (`inputFromForm` drops empty ones): the
 * form's own index of that row.
 */
export function formEnvIndex(form: LocalForm, field: string): string {
  const match = /^env\.(\d+)$/.exec(field);
  if (!match) return field;
  const sent = Number(match[1]);
  let count = -1;
  for (const [index, row] of form.env.entries()) {
    if (row.name.trim() === "" && row.value === "") continue;
    count += 1;
    if (count === sent) return `env.${index}`;
  }
  return field;
}

/** The Test's line: "acme 1.2.0 · 5 tools", or why it failed. */
export function probeLine(result: LocalProbeResult): string {
  if (!result.ok) return result.message ?? "The server didn’t start.";
  const tools = result.tools.length === 1 ? "1 tool" : `${result.tools.length} tools`;
  return result.server ? `${result.server} · ${tools}` : `Started · ${tools}`;
}

/** The server's command line, for its row: `npx -y @acme/mcp`. */
export function commandLine(server: Pick<LocalServer, "command" | "args">): string {
  return [server.command, joinArgs(server.args)].filter(Boolean).join(" ");
}
