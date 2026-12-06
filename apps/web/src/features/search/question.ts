/*
 * When Search answers on its own (contracts/search.md, "The web app"; the notes card's default):
 * the query reads like a question. One rule, here, tested. ⌘↵ asks for any query.
 */

/** Words that start a question, as typed in English. */
const QUESTION_STARTS = new Set(["who", "what", "when", "where", "why", "how", "which", "can", "could", "does", "do", "did", "is", "are", "should", "will", "would"]);

/** A question word needs this many words with it to be a question, not a search for the word. */
const MIN_QUESTION_WORDS = 3;
/** A sentence this long, of plain words, is asked as a question too. */
const MIN_SENTENCE_WORDS = 8;

/** How long the query rests before a question is asked, from the last key. */
export const AUTO_ASK_MS = 600;

const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu;
/** What makes a query a search, never a sentence: quoted phrases, code, paths and operators. */
const SEARCH_SYNTAX = /["“”`{}<>=|\\[\]/]/;

/**
 * Whether a query reads like a question: it ends with "?"; or it starts with who, what, when,
 * where, why, how, which, can, could, does, do, did, is, are, should, will or would and has 3
 * words or more; or it is a long sentence, 8 words or more of plain words.
 */
export function readsLikeQuestion(query: string): boolean {
  const text = query.trim();
  const words = text.match(WORD) ?? [];
  if (!words.length) return false;
  if (/[?？]$/.test(text)) return true;
  // "What's", "who’s": the question word with its "is".
  const first = words[0]!.toLowerCase().replace(/['’](s|re|ll|d)$/, "");
  if (QUESTION_STARTS.has(first) && words.length >= MIN_QUESTION_WORDS) return true;
  return words.length >= MIN_SENTENCE_WORDS && !SEARCH_SYNTAX.test(text);
}
