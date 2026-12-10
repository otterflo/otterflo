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

/**
 * The class of the latest message:
 * 1. an image in the message, or an attached image file: vision;
 * 2. an attached data or code file, or a code block: analysis;
 * 3. else the class whose words it uses most, the verb it opens with counting three times
 *    (design, analysis, reasoning or writing; ties in that order), unless the message is short
 *    and scores only one: a short question that mentions a word is still quick;
 * 4. else a short message is quick, a long one reasoning, and anything else writing.
 * Only classes in `allowed` (the routing table's) are answered: a rule whose class isn't there
 * gives way to the next.
 */
export function heuristicClass(facts: MessageFacts | null, allowed: readonly RouteClass[]): RouteClass | null {
  if (!facts || !allowed.length) return null;
  const has = (name: RouteClass) => allowed.includes(name);
  const text = facts.text.trim();
  const attached = (text.match(ATTACHED) ?? []).join('\n');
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
