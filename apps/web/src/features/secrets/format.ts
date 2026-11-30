/**
 * The words and rules of Settings › Secrets (W117a–c), kept out of the components so tests can
 * read them: names and values as the API takes them (contracts/secrets.md, "Names"), where a
 * secret works, which runs use it, and when it was saved and last used.
 */
import { isApiError } from "@/lib/http/errors";
import { SECRET_USES, type CreateSecretInput, type ScopeInput, type ScopeKind, type Secret, type SecretScope, type SecretUse, type UpdateSecretInput } from "./types";

// Names and values --------------------------------------------------------------------------

export const NAME_MAX = 128;
export const VALUE_MIN = 8;
export const VALUE_MAX = 16_384;

/** Names the runner and the agents set themselves (contracts/secrets.md, "Names"). */
export const RESERVED_NAMES: ReadonlySet<string> = new Set([
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "PWD",
  "TERM",
  "LANG",
  "TMPDIR",
  "HOSTNAME",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "NODE_OPTIONS",
]);
export const RESERVED_PREFIXES: readonly string[] = ["OTTERFLO_", "ANTHROPIC_", "OPENAI_", "CLAUDE_", "OPENCODE_", "CODEX_", "MCP_", "GIT_", "E2B_", "LD_", "DYLD_"];

/** A name as it is typed: capitals, with spaces, dashes and dots as `_`. */
export function normalizeName(input: string): string {
  return input.toUpperCase().replace(/[\s.-]/g, "_");
}

/** Why a name can't be saved, or null. */
export function nameProblem(name: string): string | null {
  if (!name) return "Give it a name, such as STRIPE_SECRET_KEY.";
  if (name.length > NAME_MAX) return `A name is at most ${NAME_MAX} characters.`;
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) return "Use capital letters, digits and _, starting with a letter.";
  if (RESERVED_NAMES.has(name)) return `${name} is set by Otterflo and the agents, so it can't be a secret.`;
  const prefix = RESERVED_PREFIXES.find((start) => name.startsWith(start));
  if (prefix) return `Names starting with ${prefix} are set by Otterflo and the agents.`;
  return null;
}

/** The value as the API keeps it: a line break at its end is dropped. */
export function cleanValue(value: string): string {
  return value.replace(/\r?\n$/, "");
}

/** Why a value can't be saved, or null. */
export function valueProblem(raw: string): string | null {
  const value = cleanValue(raw);
  if (!value) return "Paste the value.";
  if (value.includes("\0")) return "The value can't hold a NUL character.";
  if (value.length < VALUE_MIN) return `A value is at least ${VALUE_MIN} characters, so it can be hidden in what runs send back.`;
  if (value.length > VALUE_MAX) return `A value is at most ${VALUE_MAX.toLocaleString("en-US")} characters.`;
  return null;
}

// Times -------------------------------------------------------------------------------------

const MINUTE = 60_000;
const HOUR = 3_600_000;
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const MONTH_DAY_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function daysBefore(date: Date, now: Date): number {
  return Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
}

/** "2:00", "14:30": the 24-hour clock, as W117a writes it. */
const clock = (date: Date) => `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
const monthDay = (date: Date, now: Date) => (date.getFullYear() === now.getFullYear() ? MONTH_DAY : MONTH_DAY_YEAR).format(date);

/** W117a's Last used: "Not yet", "Just now", "12 min ago", "Today, 2:00", "Yesterday", "Nov 3". */
export function lastUsedLabel(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "Not yet";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Not yet";
  const elapsed = now.getTime() - date.getTime();
  if (elapsed < MINUTE) return "Just now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  const days = daysBefore(date, now);
  if (days <= 0) return `Today, ${clock(date)}`;
  if (days === 1) return "Yesterday";
  return monthDay(date, now);
}

/** Who saved the value, and when: "Alex Morgan · Nov 26", "Alex Morgan · just now". */
export function savedLine(secret: Pick<Secret, "updatedBy" | "createdBy" | "updatedAt">, now: Date = new Date()): string {
  const who = secret.updatedBy?.name ?? secret.createdBy?.name ?? "A former member";
  const date = new Date(secret.updatedAt);
  const when = Number.isNaN(date.getTime()) ? "" : now.getTime() - date.getTime() < MINUTE ? "just now" : monthDay(date, now);
  return when ? `${who} · ${when}` : who;
}

// Where it works ----------------------------------------------------------------------------

/** A path as W117 draws it: the gray lead (`Development /`) and the last name in ink (`web`). */
export function pathParts(path: string): { lead: string; last: string } {
  const names = path.split("/").filter(Boolean);
  if (names.length <= 1) return { lead: "", last: names[0] ?? path };
  const lead = names.length === 2 ? `${names[0]} /` : `${names[0]} / … /`;
  return { lead, last: names[names.length - 1]! };
}

/** One line for where a secret works: "Whole workspace", "Development / web", "acme/web (unmounted)". */
export function scopeText(scope: SecretScope): string {
  if (scope.kind === "workspace") return "Whole workspace";
  if (scope.kind === "repo" && !scope.path) return `${scope.repo}, no longer in Files`;
  return scope.path!.split("/").filter(Boolean).join(" / ");
}

/** The tasks row of W117b, by where the secret works. */
export function tasksLabel(kind: ScopeKind): string {
  if (kind === "repo") return "Tasks that change this repo";
  if (kind === "folder") return "Tasks that change this folder";
  return "Tasks";
}

// Which runs --------------------------------------------------------------------------------

export interface UseChip {
  label: string;
  /** A routine's chip leads with the routines mark. */
  routine?: boolean;
  /** The orange "asks first" chip after Chats. */
  asks?: boolean;
}

const hasAll = (secret: Pick<Secret, "uses" | "routines">) => SECRET_USES.every((use) => secret.uses.includes(use)) && secret.routines === null;

/** W117a's "Runs that may use it": "All runs", or Tasks, Check fixes, routines by name, Chats + "asks first". */
export function useChips(secret: Pick<Secret, "uses" | "routines">): UseChip[] {
  if (hasAll(secret)) return [{ label: "All runs" }];
  const chips: UseChip[] = [];
  if (secret.uses.includes("tasks_that_change_it")) chips.push({ label: "Tasks" });
  if (secret.uses.includes("fixing_failed_checks")) chips.push({ label: "Check fixes" });
  if (secret.uses.includes("routines")) {
    if (secret.routines?.length) for (const routine of secret.routines) chips.push({ label: routine.name, routine: true });
    else chips.push({ label: "Routines", routine: true });
  }
  if (secret.uses.includes("chats")) chips.push({ label: "Chats" }, { label: "asks first", asks: true });
  return chips;
}

/** W117c's Runs row: "Tasks, fixing checks", "All runs", "Nightly import, chats (asks first)". */
export function usesSummary(secret: Pick<Secret, "uses" | "routines">): string {
  if (hasAll(secret)) return "All runs";
  const parts: string[] = [];
  if (secret.uses.includes("tasks_that_change_it")) parts.push("tasks");
  if (secret.uses.includes("fixing_failed_checks")) parts.push("fixing checks");
  if (secret.uses.includes("routines")) parts.push(secret.routines?.length ? secret.routines.map((routine) => routine.name).join(", ") : "routines");
  if (secret.uses.includes("chats")) parts.push("chats (asks first)");
  const text = parts.join(", ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "No runs";
}

/** The tile on a secret's row (W117a): a database for a database's address, a link for other addresses, else a key. */
export function secretKind(name: string): "database" | "link" | "key" {
  if (/(^|_)(DB|DATABASE|POSTGRES|PG|MYSQL|MONGO|MONGODB|REDIS)(_|$)/.test(name) && /(_URL|_URI|_DSN)$/.test(name)) return "database";
  if (/(_URL|_URI|_WEBHOOK)$/.test(name) || name.includes("WEBHOOK")) return "link";
  return "key";
}

// The form ----------------------------------------------------------------------------------

export interface SecretForm {
  name: string;
  value: string;
  scope: ScopeKind;
  /** The folder picked under "A folder": a workspace path. */
  folderPath: string | null;
  /** The repo picked under "A repo". */
  mountId: string | null;
  uses: SecretUse[];
  /** Null: every routine. */
  routineIds: string[] | null;
}

/** W117b's defaults: the whole workspace, for tasks and check fixes. */
export function emptyForm(): SecretForm {
  return { name: "", value: "", scope: "workspace", folderPath: null, mountId: null, uses: ["tasks_that_change_it", "fixing_failed_checks"], routineIds: null };
}

/** The form for a saved secret, to change where it works or which runs use it. No value. */
export function formFor(secret: Secret): SecretForm {
  const scope = secret.scope;
  return {
    name: secret.name,
    value: "",
    scope: scope.kind,
    folderPath: scope.kind === "folder" ? scope.path : null,
    mountId: scope.kind === "repo" ? scope.mountId : null,
    uses: SECRET_USES.filter((use) => secret.uses.includes(use)),
    routineIds: secret.routines ? secret.routines.map((routine) => routine.id) : null,
  };
}

export type FormField = "name" | "value" | "scope" | "uses" | "form";
export type FormErrors = Partial<Record<FormField, string>>;

/** What the form needs before it can be sent. `value` only when it is being set. */
export function formProblems(form: SecretForm, parts: { name?: boolean; value?: boolean; scope?: boolean; uses?: boolean }): FormErrors {
  const errors: FormErrors = {};
  if (parts.name) {
    const problem = nameProblem(form.name);
    if (problem) errors.name = problem;
  }
  if (parts.value) {
    const problem = valueProblem(form.value);
    if (problem) errors.value = problem;
  }
  if (parts.scope) {
    if (form.scope === "folder" && !form.folderPath) errors.scope = "Pick a folder.";
    if (form.scope === "repo" && !form.mountId) errors.scope = "Pick a repo.";
  }
  if (parts.uses) {
    if (form.uses.length === 0) errors.uses = "Pick at least one kind of run.";
    else if (form.uses.includes("routines") && form.routineIds !== null && form.routineIds.length === 0) errors.uses = "Pick a routine, or every routine.";
  }
  return errors;
}

export function scopeInput(form: SecretForm): ScopeInput {
  if (form.scope === "folder") return { kind: "folder", path: form.folderPath ?? "" };
  if (form.scope === "repo") return { kind: "repo", mountId: form.mountId ?? "" };
  return { kind: "workspace" };
}

const usesInOrder = (uses: readonly SecretUse[]) => SECRET_USES.filter((use) => uses.includes(use));

/** POST's body (W117b). `routineIds` only when routines are picked one by one. */
export function createBody(form: SecretForm): CreateSecretInput {
  const uses = usesInOrder(form.uses);
  return {
    name: form.name,
    value: cleanValue(form.value),
    scope: scopeInput(form),
    uses,
    ...(uses.includes("routines") && form.routineIds !== null ? { routineIds: form.routineIds } : {}),
  };
}

const sameIds = (a: readonly string[] | null, b: readonly string[] | null) =>
  a === null || b === null ? a === b : a.length === b.length && a.every((id) => b.includes(id));

/** PATCH's body for W117c's "Change": only where it works and which runs use it, and only what changed. */
export function editBody(form: SecretForm, secret: Secret): UpdateSecretInput {
  const body: UpdateSecretInput = {};
  const before = formFor(secret);
  const scope = scopeInput(form);
  const scopeChanged =
    form.scope !== before.scope ||
    (scope.kind === "folder" && scope.path !== before.folderPath) ||
    (scope.kind === "repo" && scope.mountId !== before.mountId);
  if (scopeChanged) body.scope = scope;
  const uses = usesInOrder(form.uses);
  const routineIds = uses.includes("routines") ? form.routineIds : null;
  if (uses.join() !== before.uses.join() || !sameIds(routineIds, uses.includes("routines") ? before.routineIds : null)) {
    body.uses = uses;
    body.routineIds = routineIds;
  }
  return body;
}

/** Which field an API refusal belongs under: a taken name under Name, others by what they name. */
export function errorField(error: unknown): FormField {
  if (isApiError(error, "conflict")) return "name";
  if (!isApiError(error, "invalid")) return "form";
  const message = error.message;
  if (/\bvalue\b/i.test(message)) return "value";
  if (/routine|\buses\b|\bruns?\b/i.test(message)) return "uses";
  if (/\bname\b|reserved/i.test(message)) return "name";
  if (/folder|repo|scope|path/i.test(message)) return "scope";
  return "form";
}

/** Folders the scope picker offers: team folders and project folders, by path. */
export interface FolderOption {
  path: string;
  teamId: string;
}

export function folderOptions(
  teams: ReadonlyArray<{ id: string; name: string }>,
  projects: ReadonlyArray<{ teamId: string | null; path: string }>,
): FolderOption[] {
  const seen = new Set<string>();
  const options: FolderOption[] = [];
  const add = (path: string, teamId: string) => {
    const key = path.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    options.push({ path, teamId });
  };
  for (const team of teams) add(`/${team.name}`, team.id);
  for (const project of projects) if (project.teamId && project.path) add(project.path, project.teamId);
  return options.sort((a, b) => a.path.localeCompare(b.path));
}
