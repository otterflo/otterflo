import { firstName } from "@/lib/storage/authors";

/*
 * Home's words (Paper "Home · For everyone", 3QSS-0): the greeting, the line under it, what a
 * document is called on a card, and the plain numbers. Plain functions, so every case is tested.
 */

/** "Good morning", "Good afternoon" or "Good evening", by the reader's clock. */
export function greeting(now: Date, name: string): string {
  const hour = now.getHours();
  const part = hour < 5 ? "evening" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  const first = firstName(name ?? "").trim();
  return first ? `Good ${part}, ${first}` : `Good ${part}`;
}

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

/** "Three", "12": a count at the start of a sentence. */
export function countWord(count: number): string {
  return WORDS[count] ?? String(count);
}

/**
 * The line under the greeting: how many things need the person, then the newest thing an agent
 * finished for them since they were here ("Three things need you. Otterflo finished the changes
 * in Holiday drop."). Nothing to say gives an empty line.
 */
export function greetingLine(input: { waiting: number; finished: { agent: string; what: string } | null }): string {
  const parts: string[] = [];
  if (input.waiting > 0) parts.push(`${countWord(input.waiting)} ${input.waiting === 1 ? "thing needs" : "things need"} you.`);
  if (input.finished) parts.push(`${input.finished.agent} finished ${input.finished.what}.`);
  if (!parts.length) return "Nothing needs you right now.";
  return parts.join(" ");
}

/** What kind of item a card shows: "Doc", "Design", "Task", "Project", "Sheet", "Image", "PDF" or "File". */
export function kindLabel(file: { name: string; path: string; kind: "file" | "design"; mediaType: string | null }): string {
  if (file.kind === "design") return "Design";
  const segments = file.path.split("/").filter(Boolean);
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".md") && segments.length >= 3 && segments[segments.length - 2]!.toLowerCase() === "tasks") return "Task";
  if (lower === "project.md") return "Project";
  if (/\.(md|markdown|txt|docx?)$/.test(lower)) return "Doc";
  if (/\.(csv|tsv|xlsx?)$/.test(lower)) return "Sheet";
  if (lower.endsWith(".pdf") || file.mediaType === "application/pdf") return "PDF";
  if (file.mediaType?.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|avif)$/.test(lower)) return "Image";
  return "File";
}

/**
 * A document's title as people read it: its first heading, or for a page without one its name
 * without `.md`. Other files keep their name. Markdown marks in the heading are dropped.
 */
export function documentTitle(name: string, text: string | null | undefined): string {
  const stem = /\.md$/i.test(name) && name.length > 3 ? name.slice(0, -3) : name;
  if (!text) return stem;
  let fenced = false;
  let front = false;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length && index < 60; index++) {
    const line = lines[index]!.trim();
    // Front matter: a `title:` in it counts.
    if (index === 0 && line === "---") {
      front = true;
      continue;
    }
    if (front) {
      if (line === "---") front = false;
      else {
        const title = /^title:\s*["']?(.+?)["']?\s*$/i.exec(line);
        if (title?.[1]) return title[1];
      }
      continue;
    }
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    if (heading) {
      const plain = heading[1]!
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__|`|~~)/g, "")
        .replace(/\s+#+\s*$/, "")
        .trim();
      if (plain) return plain;
    }
  }
  return stem;
}

/**
 * What Home calls a file (Jump back in, suggestions, Since you were here): a project's project.md
 * is its project, by the front matter's `name` or else its folder's name; a folder's AGENTS.md is
 * its notes, as the Guide calls them ("Sales's notes"); a design's design.json is the design;
 * anything else is `documentTitle`'s.
 */
export function itemTitle(file: { name: string; path: string }, text?: string | null): string {
  const segments = file.path.split("/").filter(Boolean);
  if (file.name === "AGENTS.md" && segments.length >= 2) return `${segments[segments.length - 2]}'s notes`;
  // A design's manifest is the design: its folder's name.
  if (file.name.toLowerCase() === "design.json" && segments.length >= 2) return segments[segments.length - 2]!;
  if (file.name.toLowerCase() === "project.md") {
    const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text ?? "");
    const named = front ? /^name:\s*["']?(.+?)["']?\s*$/im.exec(front[1]!) : null;
    if (named?.[1]) return named[1];
    if (segments.length >= 2) return segments[segments.length - 2]!;
  }
  return documentTitle(file.name, text);
}

/** "A and B", "A, B and C", "A, B, C and 2 more": names in a sentence. */
export function listWords(names: readonly string[], max = 3): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0]!;
  if (names.length <= max) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}
