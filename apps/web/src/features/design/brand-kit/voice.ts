/*
 * The brand's voice, from `brand.md` in the kit folder (contracts/design.md, "The brand kit"):
 * the bullets under its Do, Don't, Say and Avoid headings. Agents read the whole file; the kit
 * view (W107) lists these four. Forgiving: any heading level, any case, a trailing colon, a
 * curly apostrophe, and Say and Avoid bullets that list several words split at commas.
 */

export interface BrandVoice {
  do: string[];
  dont: string[];
  say: string[];
  avoid: string[];
}

export const emptyVoice = (): BrandVoice => ({ do: [], dont: [], say: [], avoid: [] });

type Section = keyof BrandVoice;

const SECTIONS: Record<string, Section> = {
  do: "do",
  "do's": "do",
  dos: "do",
  "don't": "dont",
  dont: "dont",
  "don'ts": "dont",
  donts: "dont",
  "do not": "dont",
  say: "say",
  avoid: "avoid",
};

function sectionOf(heading: string): Section | null {
  const key = heading
    .replace(/[’‘`]/g, "'")
    .replace(/[:.]+\s*$/, "")
    .replace(/[*_]/g, "")
    .trim()
    .toLowerCase();
  return SECTIONS[key] ?? null;
}

/** Inline Markdown as plain text: emphasis, code and links keep their words. */
export function plainInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_]+)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;

/** The Do, Don't, Say and Avoid bullets of a `brand.md`, in order, without duplicates. */
export function parseVoice(markdown: string): BrandVoice {
  const voice = emptyVoice();
  let section: Section | null = null;
  let fenced = false;
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const heading = HEADING.exec(line);
    if (heading) {
      section = sectionOf(heading[1] ?? "");
      continue;
    }
    if (!section) continue;
    const bullet = BULLET.exec(line);
    if (!bullet) continue;
    const text = plainInline(bullet[1] ?? "");
    if (!text) continue;
    const items = section === "say" || section === "avoid" ? text.split(/\s*[,;]\s*/) : [text];
    for (const item of items) {
      const clean = section === "say" || section === "avoid" ? item.replace(/^["“”']+|["“”'.]+$/g, "").trim() : item;
      if (clean && !voice[section].some((known) => known.toLowerCase() === clean.toLowerCase())) voice[section].push(clean);
    }
  }
  return voice;
}

/** Whether a voice has anything to show. */
export function hasVoice(voice: BrandVoice): boolean {
  return voice.do.length + voice.dont.length + voice.say.length + voice.avoid.length > 0;
}
