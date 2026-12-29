// Auto's local classifier (contracts/model-routing.md, "Classes"): what kind of work the
// latest message asks for, from its own words and attachments, with no model call. It is the
// fallback when no decision model is configured or it fails, so it is quick and never throws.
import type { RouteClass, RouteMessage } from './types.js';

/** What the router reads of the latest message a person wrote. */
export interface MessageFacts {
  text: string;
  /** Image blocks in the message itself (a pasted screenshot). */
  images: number;
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|heic)\b/i;
const DATA_FILE = /\.(csv|tsv|xlsx?|json|jsonl|parquet|sql|sqlite|db|ipynb|py|ts|tsx|js|jsx|rs|go|java|rb|php|c|cc|cpp|h|cs|kt|swift|sh)\b/i;
/** The lines Otterflo adds to an instruction for attached files ("Attached: /Marketing/q4.csv"). */
const ATTACHED = /^attached\b[^\n]*$/gim;
/**
 * And for what the message is about (contracts/agent-runs.md, "What a message is about"): the thing,
 * then what was pointed at in it; and for what people wrote to each other before it ("Messages for
 * people only"). Names, labels and quotes in them are between double quotes.
 */
const ABOUT = /^Attached (?:as what|with that card|from this chat)\b[^\n]*$/gm;
/** How the lines start for what others wrote: a file named there isn't one this message is about. */
const SAID = 'Attached from this chat';
/** Stands for what was between double quotes in such a line. */
const QUOTE = '"…"';
const CODE_FENCE = /```/;

/** Words that point to each kind of work. Each match adds one to its class. */
const WORDS: Record<Exclude<RouteClass, 'vision' | 'quick'>, RegExp> = {
  design:
    /\b(design\w*|redesign\w*|artboards?|mock-?ups?|wireframes?|landing pages?|hero|layouts?|logos?|icons?|branding|palettes?|typography|fonts?|slides?|decks?|posters?|banners?|illustrations?|moodboards?|style guides?|prototypes?|screens?)\b/gi,
  analysis:
    /\b(analy[sz]\w*|spreadsheets?|datasets?|data|csv|excel|pivot|charts?|graphs?|metrics?|kpis?|sql|quer(?:y|ies)|regression|forecast\w*|statistic\w*|averages?|median|correlat\w*|calculat\w*|compute|reconcil\w*|debug\w*|stack traces?|tracebacks?|exceptions?|bugs?|refactor\w*|functions?|scripts?|code|compil\w*|tests?|numbers)\b/gi,
  reasoning:
    /\b(prove|proof|plan\w*|strateg\w*|trade-?offs?|pros and cons|weigh|decide|decisions?|architecture|root cause|step by step|think through|reason\w*|why|what if|evaluat\w*|assess\w*|compar\w*|options|roadmap|risks?|investigat\w*)\b/gi,
  writing:
    /\b(write|rewrite|draft\w*|edit|proofread|polish|summari[sz]\w*|summary|emails?|letters?|blog|posts?|articles?|essays?|copy|captions?|newsletters?|announcements?|press release|bio|tone|translat\w*|outlines?|memos?|reports?|proposals?|reply|respond)\b/gi,
};

/** The verb a request opens with says the most: it counts as three words. */
const LEADING: Array<[Exclude<RouteClass, 'vision' | 'quick'>, RegExp]> = [
  ['writing', /^(?:please\s+)?(write|rewrite|draft|edit|proofread|polish|summari[sz]e|translate|reply|respond|outline)\b/i],
  ['design', /^(?:please\s+)?(design|redesign|mock|sketch|lay out|style)\b/i],
  ['analysis', /^(?:please\s+)?(analy[sz]e|calculate|compute|debug|fix|refactor|query|reconcile|chart|graph|forecast)\b/i],
  ['reasoning', /^(?:please\s+)?(plan|decide|compare|evaluate|assess|investigate|weigh|prove|think)\b/i],
];
const LEADING_WEIGHT = 3;

/** When scores tie, the earlier class wins. */
const TIE_ORDER: Array<Exclude<RouteClass, 'vision' | 'quick'>> = ['design', 'analysis', 'reasoning', 'writing'];

/** A short question or greeting with no other signal is quick work. */
const QUICK_CHARS = 160;
/** A long request with no other signal is worth reasoning about. */
const LONG_CHARS = 2_000;

/** The text of a message's content: a string, or its text blocks. */
export function messageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => {
      const item = block as { type?: unknown; text?: unknown } | null;
      return item && item.type === 'text' && typeof item.text === 'string' ? item.text : '';
    })
    .filter(Boolean)
    .join('\n');
}

/** How many image blocks a message's content has. */
export function messageImages(content: unknown): number {
  if (!Array.isArray(content)) return 0;
  return content.filter((block) => (block as { type?: unknown } | null)?.type === 'image').length;
}

/** The latest message a person wrote, or null when there is none. */
export function latestUserMessage(messages: readonly RouteMessage[]): MessageFacts | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    if (message.role !== 'user') continue;
    return { text: messageText(message.content), images: messageImages(message.content) };
  }
  return null;
}

/** An about line with each quote in it as `"…"`, and what the quotes say, in order. */
function readAbout(line: string): { plain: string; quotes: string[] } {
  const quotes: string[] = [];
  let plain = '';
  for (let at = 0; at < line.length; at += 1) {
    if (line[at] !== '"') {
      plain += line[at];
      continue;
    }
    let end = at + 1;
    // A backslash goes with the character after it.
    while (end < line.length && line[end] !== '"') end += line[end] === '\\' ? 2 : 1;
    quotes.push(line.slice(at + 1, end));
    plain += QUOTE;
    at = end;
  }
  return { plain, quotes };
}

/** The message without the words its about lines quote: they are what it points at, or what others said, never what it asks for. */
export function withoutQuotes(text: string): string {
  return text.replace(ABOUT, (line) => readAbout(line).plain);
}

/** An about line up to what was pointed at: the thing, whose path ends it, in quotes when its names need them. */
function thingOf(line: string): string {
  if (line.startsWith(SAID)) return '';
  const { plain, quotes } = readAbout(line);
  const thing = plain.split(', pointing at ')[0]!;
  const last = quotes[thing.split(QUOTE).length - 2] ?? '';
  return /[:,] "…"$/.test(thing) && last.startsWith('/') ? `${thing} ${last}` : thing;
}

/**
 * The class of the latest message:
 * 1. an image in the message, or an attached image file: vision;
 * 2. an attached data or code file, or a code block: analysis;
 * 3. else the class whose words it uses most, the verb it opens with counting three times
 *    (design, analysis, reasoning or writing; ties in that order), unless the message is short
 *    and scores only one: a short question that mentions a word is still quick;
 * 4. else a short message is quick, a long one reasoning, and anything else writing.
 * Only classes in `allowed` (the routing table's) are answered: a rule whose class isn't there
 * gives way to the next. A file the message is about counts as attached; nothing else that Otterflo
 * says of what it is about, nor a word quoted there, says anything about the work.
 */
export function heuristicClass(facts: MessageFacts | null, allowed: readonly RouteClass[]): RouteClass | null {
  if (!facts || !allowed.length) return null;
  const has = (name: RouteClass) => allowed.includes(name);
  const text = withoutQuotes(facts.text).trim();
  const attached = (facts.text.replace(ABOUT, thingOf).match(ATTACHED) ?? []).join('\n');
  // The person's own words: without Otterflo's attachment lines.
  const words = text.replace(ATTACHED, '').trim();
  if (has('vision') && (facts.images > 0 || IMAGE_FILE.test(attached))) return 'vision';
  if (has('analysis') && (DATA_FILE.test(attached) || CODE_FENCE.test(words))) return 'analysis';
  const scores = new Map<RouteClass, number>();
  for (const name of TIE_ORDER) {
    if (!has(name)) continue;
    scores.set(name, (words.match(WORDS[name]) ?? []).length);
  }
  for (const [name, verb] of LEADING) {
    if (scores.has(name) && verb.test(words)) scores.set(name, scores.get(name)! + LEADING_WEIGHT);
  }
  let best: RouteClass | null = null;
  for (const name of TIE_ORDER) {
    const score = scores.get(name) ?? 0;
    if (score > 0 && (best === null || score > scores.get(best)!)) best = name;
  }
  const short = words.length <= QUICK_CHARS;
  // A short question that only mentions a word or so ("Is the API down?") is still quick.
  if (best && !(short && has('quick') && scores.get(best)! < 2)) return best;
  if (has('quick') && short) return 'quick';
  if (has('reasoning') && words.length > LONG_CHARS) return 'reasoning';
  if (has('writing')) return 'writing';
  return allowed[0] ?? null;
}
