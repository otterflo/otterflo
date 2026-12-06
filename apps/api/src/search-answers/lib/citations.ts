// Citations in an answer (contracts/search.md, "The stream"): the model cites a source by its
// number in square brackets right after a claim, `[1]`, `[1, 3]` or `[1][3]`. A number with no
// source is taken out; the rest map to sources. The web app reads markers the same way
// (apps/web/src/features/search/answer-text.ts). Framework-free.

/** A marker: one to three numbers in square brackets, separated by commas. */
const MARKER = /\[(\d{1,3}(?:\s*,\s*\d{1,3}){0,9})\]/g;

/** A part of an answer: words, or the sources a marker cites. */
export type AnswerPart = { text: string } | { cites: number[] };

/** The answer in parts; a marker's numbers that aren't between 1 and `count` are dropped. */
export function answerParts(text: string, count: number): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let at = 0;
  for (const match of text.matchAll(MARKER)) {
    const cites = [...new Set(match[1]!.split(',').map((value) => Number(value.trim())))].filter((n) => Number.isInteger(n) && n >= 1 && n <= count);
    if (match.index > at) parts.push({ text: text.slice(at, match.index) });
    if (cites.length) {
      const last = parts.at(-1);
      // `[1][3]` is one place citing two sources.
      if (last && 'cites' in last) last.cites.push(...cites.filter((n) => !last.cites.includes(n)));
      else parts.push({ cites });
    }
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** The sources an answer cites, each once, in the order it first cites them. */
export function citationsOf(text: string, count: number): number[] {
  const cited: number[] = [];
  for (const part of answerParts(text, count)) {
    if ('cites' in part) for (const n of part.cites) if (!cited.includes(n)) cited.push(n);
  }
  return cited;
}

/** The answer with its markers kept only for sources that exist, and no space left before a marker's place. */
export function cleanAnswer(text: string, count: number): string {
  return answerParts(text, count)
    .map((part) => ('cites' in part ? part.cites.map((n) => `[${n}]`).join('') : part.text))
    .join('')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .trim();
}

/** A source as a chat links it: its title and address; null for one with no page (a person). */
export interface LinkedSource {
  n: number;
  title: string;
  url: string | null;
}

/** `]`, `[`, and a backslash, escaped for a Markdown link's words. */
const linkWords = (title: string) => title.replace(/[\\[\]]/g, (char) => `\\${char}`);

/**
 * The answer as a chat message (contracts/search.md, "Open as chat"): each marker becomes links
 * to its sources, `[Launch plan](…)`, which the chat shows as chips; a source with no page is
 * left out, and a marker with none left goes.
 */
export function linkCitations(text: string, sources: readonly LinkedSource[]): string {
  const byNumber = new Map(sources.map((source) => [source.n, source]));
  return answerParts(text, Math.max(0, ...sources.map((source) => source.n)))
    .map((part) => {
      if (!('cites' in part)) return part.text;
      const links = part.cites
        .map((n) => byNumber.get(n))
        .filter((source): source is LinkedSource & { url: string } => !!source?.url)
        .map((source) => `[${linkWords(source.title)}](${source.url})`);
      return links.length ? ` ${links.join(' ')}` : '';
    })
    .join('')
    .replace(/ {2,}/g, ' ')
    .replace(/ +([.,;:!?])/g, '$1')
    .trim();
}

/** The answer without its markers, for a follow-up's thread: the earlier numbers mean other sources. */
export function withoutMarkers(text: string): string {
  return text
    .replace(MARKER, '')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
