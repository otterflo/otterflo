// What agents and the map say about a mounted repo (contracts/github.md, "Repo info"): its README's
// first lines and an automatic one-line summary, from what GitHub holds. No model writes any of it.
// Framework-free.

/** README names, in the order they win, compared without case. */
export const README_NAMES = ['readme.md', 'readme', 'readme.markdown', 'readme.rst', 'readme.txt'] as const;
/** What is kept of a README. */
export const README_LINES = 20;
export const README_CHARS = 2000;
/** The longest summary. */
export const SUMMARY_CHARS = 280;
/** Main languages kept. */
export const MAX_LANGUAGES = 5;
/** Bytes of a README read. */
export const README_BYTES = 64 * 1024;

/** The README among a folder's entries (the repo's top), or null. */
export function readmeOf(entries: ReadonlyArray<{ name: string; kind: string }>): string | null {
  for (const wanted of README_NAMES) {
    const found = entries.find((entry) => entry.kind === 'file' && entry.name.toLowerCase() === wanted);
    if (found) return found.name;
  }
  return null;
}

/** A line that says nothing in plain text: blank, a badge or image, HTML, a horizontal rule. */
function isNoise(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^<\/?[a-z!][^>]*>?/i.test(trimmed)) return true;
  if (/^(\[?!\[[^\]]*\]\([^)]*\)\]?(\([^)]*\))?\s*)+$/.test(trimmed)) return true;
  return /^(-{3,}|\*{3,}|_{3,}|={3,})$/.test(trimmed);
}

/** The README's first lines worth reading: leading blank lines, badges and HTML left out, then at most 20 lines and 2,000 characters. */
export function readmeExcerpt(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let start = 0;
  while (start < lines.length && isNoise(lines[start]!)) start++;
  const kept: string[] = [];
  let chars = 0;
  for (const raw of lines.slice(start)) {
    if (kept.length >= README_LINES) break;
    const line = raw.replace(/\s+$/, '');
    if (chars + line.length > README_CHARS) {
      const room = README_CHARS - chars;
      if (room > 20) kept.push(`${line.slice(0, room - 1)}…`);
      break;
    }
    kept.push(line);
    chars += line.length + 1;
  }
  while (kept.length && !kept[kept.length - 1]!.trim()) kept.pop();
  return kept;
}

/** Markdown as its words: links and images as their text, emphasis and code marks gone. */
function plain(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__|\*|_|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** At most `max` characters, cut at a word with "…". */
export function clip(text: string, max = SUMMARY_CHARS): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}…`;
}

/** The README's first paragraph that isn't a heading, a badge, HTML, a list or code, as plain text; null when it has none. */
export function firstParagraph(text: string): string | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let inCode = false;
  let paragraph: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(```|~~~)/.test(trimmed)) {
      inCode = !inCode;
      if (paragraph.length) break;
      continue;
    }
    if (inCode) continue;
    const skip = !trimmed || isNoise(line) || /^#{1,6}\s/.test(trimmed) || /^[=-]+$/.test(trimmed) || /^([-*+]|\d+\.)\s/.test(trimmed) || /^>/.test(trimmed) || /^\|/.test(trimmed);
    if (skip) {
      if (paragraph.length) break;
      continue;
    }
    paragraph.push(trimmed);
  }
  const words = plain(paragraph.join(' '));
  return words ? words : null;
}

/** The automatic summary: GitHub's description, else the README's first paragraph; null with neither. */
export function autoSummary(description: string | null | undefined, readme: string | null | undefined): string | null {
  const said = description?.trim();
  if (said) return clip(said);
  const paragraph = readme ? firstParagraph(readme) : null;
  return paragraph ? clip(paragraph) : null;
}

/** GitHub's languages (`{ TypeScript: 120034, Go: 5200 }`) as names, biggest first, at most 5. */
export function mainLanguages(bytes: Record<string, number> | null | undefined, fallback?: string | null): string[] {
  const named = Object.entries(bytes ?? {})
    .filter(([, size]) => typeof size === 'number' && size > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name)
    .slice(0, MAX_LANGUAGES);
  if (named.length) return named;
  return fallback ? [fallback] : [];
}
