import { firstName } from "@/lib/storage/authors";
import { markerTitle } from "@/features/files/item-titles";
import { inlinePlainText } from "@/lib/markdown/inline";

/*
 * Home's words: the greeting, what a document is called and what kind of thing it is, and names in a
 * sentence. Plain functions, so every case is tested.
 */

/** "Good morning", "Good afternoon" or "Good evening", by the reader's clock, and their first name (null without one). */
export function greetingParts(now: Date, name: string): { lead: string; name: string | null } {
  const hour = now.getHours();
  const part = hour < 5 ? "evening" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  const first = firstName(name ?? "").trim();
  return { lead: `Good ${part}`, name: first || null };
}

/** "Good morning, Alex", or "Good morning" without a name. */
export function greeting(now: Date, name: string): string {
  const parts = greetingParts(now, name);
  return parts.name ? `${parts.lead}, ${parts.name}` : parts.lead;
}

/** "Welcome to Acme, Alex", on somebody's first day in a workspace. */
export function welcome(workspace: string, name: string): string {
  const first = firstName(name ?? "").trim();
  return first ? `Welcome to ${workspace}, ${first}` : `Welcome to ${workspace}`;
}

/** What kind of thing a card or a row is about: "Doc", "Design", "Skill", "Task", "Project", "Sheet", "Image", "PDF", "Folder" or "File". */
export function kindLabel(file: { name: string; path: string; kind: "file" | "design" | "skill" | "memory" | "folder"; mediaType: string | null }): string {
  if (file.kind === "folder") return "Folder";
  if (file.kind === "design") return "Design";
  if (file.kind === "skill") return "Skill";
  if (file.kind === "memory") return "Memory";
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
 * without `.md`. Other files keep their name. Of the heading's Markdown only the words show.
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
      // Without the `#`s that may close a heading, and the `\` of a line break in it.
      const plain = inlinePlainText(heading[1]!.replace(/\s+#+\s*$/, "").replace(/(?<!\\)\\$/, "")).trim();
      if (plain) return plain;
    }
  }
  return stem;
}

/**
 * What Home calls a file: a file that marks something by what it marks (features/files/item-titles.ts:
 * a skill's SKILL.md its skill, a project's project.md its project, a design's design.json the design,
 * a memory file its place's memory, a folder's AGENTS.md its notes); anything else is `documentTitle`'s.
 */
export function itemTitle(file: { name: string; path: string }, text?: string | null): string {
  return markerTitle(file, text) ?? documentTitle(file.name, text);
}

/** "A and B", "A, B and C", "A, B, C and 2 more": names in a sentence. */
export function listWords(names: readonly string[], max = 3): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0]!;
  if (names.length <= max) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}
