import { describe, expect, it } from "vitest";

// The app's own sources as text, to catch links built by hand. Read from disk, as focus-styles.test.ts does.
const fs = "node:fs";
const { readFileSync, readdirSync, statSync } = (await import(/* @vite-ignore */ fs)) as {
  readFileSync: (path: URL, encoding: "utf8") => string;
  readdirSync: (path: URL) => string[];
  statSync: (path: URL) => { isDirectory: () => boolean };
};
const src = new URL("../", import.meta.url);

function sources(dir: URL, prefix = ""): Array<{ name: string; text: string }> {
  return readdirSync(dir).flatMap((entry) => {
    const url = new URL(entry, dir);
    if (statSync(url).isDirectory()) return entry === "__tests__" ? [] : sources(new URL(`${entry}/`, dir), `${prefix}${entry}/`);
    return /\.tsx?$/.test(entry) ? [{ name: `${prefix}${entry}`, text: readFileSync(url, "utf8") }] : [];
  });
}

// Workspace pages live under /w/{slug} (contracts/web-addresses.md); their links come from lib/links.ts.
const OLD = [
  /\bto(?:=|: )"\/(?:chats|tasks|search|inbox|connections|plugins|settings|routines|files)\b/,
  /\bto(?:=|: )"\/"(?![^\n]*search=\{\{\}\})/,
  /search: \{ file:/,
  /\/\?file=/,
];
// Where old forms are read, to redirect them, or where `/` is meant (the picker or the last workspace).
const ALLOWED = new Set(["lib/links.ts", "router.tsx", "shell/app-frame.tsx", "features/workspaces/open-workspace.ts", "features/settings/invite-page.tsx"]);

describe("links into a workspace", () => {
  it("are built with lib/links.ts, never as fixed paths", () => {
    const found = sources(src)
      .filter((file) => !ALLOWED.has(file.name))
      .flatMap((file) =>
        file.text
          .split("\n")
          .map((line, index) => ({ line, index }))
          .filter(({ line }) => OLD.some((pattern) => pattern.test(line)))
          .map(({ line, index }) => `${file.name}:${index + 1}: ${line.trim()}`),
      );
    expect(found).toEqual([]);
  });
});
