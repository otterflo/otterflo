import type { PrivateFile, PrivateFileKind, PrivateFileUses } from "@/features/desktop/bridge";
import { baseName, plural } from "../format";
import type { RepoEntry } from "../types";

/*
 * A repo's private files: files git skips that the code needs, such as `.env.local`, which agents on this
 * computer may use (contracts/desktop.md, "Private files"). They stay on the computer, so only the desktop
 * app shows them. Plain functions, tested without a DOM.
 */

const KINDS: Record<Exclude<PrivateFileKind, "env">, string> = {
  signIn: "Package sign-in",
  certificate: "Certificate",
  serviceKey: "Service key",
  settings: "Settings",
};

/** What a file holds: "12 keys", "Certificate". */
export function whatItHolds({ kind, keys }: Pick<PrivateFile, "kind" | "keys">): string {
  if (kind !== "env") return KINDS[kind];
  return keys.length ? plural(keys.length, "key") : "No keys yet";
}

/** The same where people pick: that its keys are the live ones matters more than how many there are. */
export const foundWords = (file: Pick<PrivateFile, "kind" | "keys" | "live">): string => (file.live ? "Live keys" : whatItHolds(file));

/** Picked from the start: what a repo needs to run, but not the live keys, nor settings that only look like it. */
export const startsPicked = ({ live, kind }: Pick<PrivateFile, "live" | "kind">): boolean => !live && kind !== "settings";

/** "node_modules, dist and logs are left out", or null when nothing was. */
export function leftOutWords(names: readonly string[]): string | null {
  if (!names.length) return null;
  if (names.length === 1) return `${names[0]} is left out`;
  const named = names.length > 3 ? names.slice(0, 2) : names.slice(0, -1);
  const last = names.length > 3 ? `${names.length - 2} more folders` : names.at(-1);
  return `${named.join(", ")} and ${last} are left out`;
}

export type Use = "both" | "tasks" | "chats";

export const USES: Record<Use, { label: string; uses: PrivateFileUses }> = {
  both: { label: "Tasks and chats here", uses: { tasks: true, chats: true } },
  tasks: { label: "Tasks here", uses: { tasks: true, chats: false } },
  chats: { label: "Chats here", uses: { tasks: false, chats: true } },
};

// --- in the repo's list of files --------------------------------------------------------------------------

/** A line of a folder: git's own file or folder, a private file, or a folder that holds only private ones. */
export type FolderLine = { kind: "entry"; entry: RepoEntry } | { kind: "private"; file: PrivateFile } | { kind: "private-folder"; name: string; path: string };

const nameOf = (line: FolderLine): string => (line.kind === "entry" ? line.entry.name : line.kind === "private" ? baseName(line.file.path) : line.name);
const isFolder = (line: FolderLine): boolean => (line.kind === "entry" ? line.entry.kind === "folder" : line.kind === "private-folder");
const after = (a: string, b: string): boolean => a.localeCompare(b, "en", { sensitivity: "base" }) > 0;

/** A folder's files as git has them, with the private ones where their names belong. A file git has at this branch stays git's. */
export function withPrivateFiles(entries: readonly RepoEntry[], files: readonly PrivateFile[], folder: string): FolderLine[] {
  const lines: FolderLine[] = entries.map((entry) => ({ kind: "entry", entry }));
  const start = folder ? `${folder}/` : "";
  const known = new Set(entries.map(({ name }) => name));
  for (const file of files) {
    if (!file.path.startsWith(start)) continue;
    const [name, ...deeper] = file.path.slice(start.length).split("/");
    if (!name || known.has(name)) continue;
    known.add(name);
    const line: FolderLine = deeper.length ? { kind: "private-folder", name, path: start + name } : { kind: "private", file };
    const next = lines.findIndex((other) => (isFolder(line) ? !isFolder(other) || after(nameOf(other), name) : !isFolder(other) && after(nameOf(other), name)));
    lines.splice(next === -1 ? lines.length : next, 0, line);
  }
  return lines;
}

// --- what an agent asked for ------------------------------------------------------------------------------

/** Whether a text names a file: `.env` isn't in `.env.example`, nor in `my.env`. */
export function names(text: string, file: string): boolean {
  for (let at = text.indexOf(file); at !== -1; at = text.indexOf(file, at + 1)) {
    const before = text[at - 1] ?? " ";
    const behind = text.slice(at + file.length, at + file.length + 2);
    if (!/[\w.-]/.test(before) && !/^(?:[\w/-]|\.\w)/.test(behind)) return true;
  }
  return false;
}

/**
 * The file an agent's answer says it needs: one that is in a repo's folder here, wasn't added, and that
 * nobody said "Not now" to. Its whole path says more than its name, and a repo the answer names goes first.
 */
export function askedFor<Repo extends { name: string }>(text: string, repos: readonly { mount: Repo; found: readonly PrivateFile[]; notNow: readonly string[] }[]): { mount: Repo; file: PrivateFile } | null {
  const named = repos.flatMap(({ mount, found, notNow }) =>
    found
      .filter(({ path }) => !notNow.includes(path) && names(text, baseName(path)))
      .map((file) => ({ mount, file, sure: Number(names(text, mount.name)) * 2 + Number(names(text, file.path)) })),
  );
  const best = named.reduce<(typeof named)[number] | null>((one, other) => (one && one.sure >= other.sure ? one : other), null);
  return best && { mount: best.mount, file: best.file };
}
