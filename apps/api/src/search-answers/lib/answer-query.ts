// What an answer searches for (contracts/search.md, "Sources: who sees what"): a question's
// words, without the common words of questions, any of them matching as a prefix. A search
// needs every word in one part; a question rarely has all its words in one file, so an answer
// takes the things that have the most of them. Framework-free.
import { MAX_QUERY_WORDS, MAX_WORD_CHARS, type ParsedQuery } from '../../search/lib/query.js';
import { WORD_CHAR } from '../../search/lib/text.js';

/** The common words of English questions, which find everything and say nothing. */
export const QUESTION_WORDS: ReadonlySet<string> = new Set(
  (
    'a about above after again against all also am an and any are as at be been before being below between both but by can could did do does ' +
    'doing done down during each else ever few for from get gets got had has have having he her here hers him his how i if in into is it its ' +
    'just know let like many may me might more most much must my need no nor not now of off on once one only or other our ours out over own ' +
    'please same say says she should show so some still such tell than that the their theirs them then there these they this those through ' +
    'to too under until up us very was we were what whats when where which while who whom whose why will with would yet you your yours'
  ).split(' '),
);

const WORDS = new RegExp(`[${WORD_CHAR}]+`, 'gu');

/** A text's words, lower-cased and cut as search cuts them, in order, each once. */
export function wordsOf(text: string): string[] {
  const seen = new Set<string>();
  for (const raw of text.normalize('NFC').match(WORDS) ?? []) {
    const word = Array.from(raw).slice(0, MAX_WORD_CHARS).join('').toLowerCase();
    seen.add(word);
  }
  return [...seen];
}

/** The words that say what a question is about: without the common ones, unless it has nothing else. */
export function contentWords(text: string): string[] {
  const words = wordsOf(text);
  const content = words.filter((word) => !QUESTION_WORDS.has(word) && !/^\p{N}$/u.test(word));
  return content.length ? content : words;
}

/**
 * The search for an answer: the question's content words, then the earlier questions' of its
 * thread, at most 12, any of them matching as a prefix. Null when the question has no word.
 */
export function answerQuery(question: string, earlier: readonly string[] = []): ParsedQuery | null {
  const words: string[] = [];
  for (const text of [question, ...earlier]) {
    for (const word of contentWords(text)) {
      if (words.length >= MAX_QUERY_WORDS) break;
      if (!words.includes(word)) words.push(word);
    }
  }
  if (!words.length) return null;
  // Words are letters, marks and digits only: quoting them needs no escapes.
  return { units: words.map((word) => [word]), tsquery: words.map((word) => `'${word}':*`).join(' | ') };
}
