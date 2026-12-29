/*
 * "@" in the message box. The name typed after it finds the chat's people and agents, and files. A
 * file picked there turns into a chip on the message; a name stays in the words as plain text, and
 * is read back out of them here (`namesIn`): by the box, to see who a message is for, and where names
 * are drawn (./mention-text.tsx).
 */

export interface Mention {
  /** Where the "@" is. */
  start: number;
  /** The caret: the end of what was typed after the "@". */
  end: number;
  query: string;
}

const MAX_QUERY = 80;

/** The wide one is what a Chinese or Japanese keyboard types. */
const AT = /[@＠]/;

/** A sign of a script that puts no spaces between words, or, as Korean does, hangs its endings on a name. */
const SIGN = String.raw`[\p{scx=Hani}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}\p{scx=Thai}\p{scx=Laoo}\p{scx=Khmr}\p{scx=Mymr}]`;
/** A letter or a digit where words have spaces between them. */
const WORD = new RegExp(String.raw`(?!${SIGN})[\p{L}\p{N}_]`, "u");
/** What else is before the "@" of an address, a link, a path or code. */
const JOINS = /[.+\-/=%#~<>`\\@＠]/;
/** After a name that isn't all of it: "@Samantha" has a Sam, "@otterflo/ui" is a package. */
const GOES_ON = new RegExp(`^[-/]?${WORD.source}`, "u");

const startsName = (text: string, at: number) => at === 0 || !(WORD.test(text[at - 1]!) || JOINS.test(text[at - 1]!));

const FENCE = /^ {0,3}(`{3,}|~{3,})([^`\n]*)$/gm;

/** Where a text has blocks of code. One without its last fence is none: a slip there would keep a name from being heard. */
function codeBlocks(text: string): Array<{ start: number; end: number }> {
  const blocks: Array<{ start: number; end: number }> = [];
  let open: { mark: string; start: number } | null = null;
  for (const fence of text.matchAll(FENCE)) {
    const mark = fence[1]!;
    if (!open) open = { mark, start: fence.index };
    else if (mark.startsWith(open.mark) && fence[2]!.trim() === "") {
      blocks.push({ start: open.start, end: fence.index });
      open = null;
    }
  }
  return blocks;
}

/**
 * The mention being typed at the caret: an "@" where a name can start, then the characters up to the
 * caret, with no space among them.
 */
export function mentionAt(text: string, caret: number): Mention | null {
  if (caret < 1 || caret > text.length) return null;
  for (let index = caret - 1; index >= 0 && caret - index <= MAX_QUERY + 1; index--) {
    const char = text[index]!;
    if (AT.test(char)) return startsName(text, index) ? { start: index, end: caret, query: text.slice(index + 1, caret) } : null;
    if (/\s/.test(char)) return null;
  }
  return null;
}

/** Takes the "@query" out of the text once a file is picked; the caret goes where it was. */
export function removeMention(text: string, mention: Mention): { text: string; caret: number } {
  const before = text.slice(0, mention.start);
  let after = text.slice(mention.end);
  // Don't leave two spaces where the mention was.
  if (before.endsWith(" ") && after.startsWith(" ")) after = after.slice(1);
  return { text: before + after, caret: before.length };
}

/** Puts a picked name in place of the "@query", with a space after it to go on typing. */
export function insertName(text: string, mention: Mention, name: string): { text: string; caret: number } {
  const before = text.slice(0, mention.start);
  const after = text.slice(mention.end).replace(/^ /, "");
  const written = `@${name} `;
  return { text: before + written + after, caret: before.length + written.length };
}

/** The words of a name, as they are compared: no accents, no capitals. "OpenCode" has two, and where names have no spaces each sign is one. */
const WORDS = new RegExp(String.raw`${SIGN}|(?:(?!${SIGN})[\p{L}\p{N}])+`, "gu");
const wordsOf = (name: string): string[] =>
  name.replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 ").normalize("NFD").replace(/\p{M}+/gu, "").normalize("NFC").toLowerCase().match(WORDS) ?? [];

/**
 * The people or agents that what is typed after the "@" finds: it begins a word of their name, or some
 * of its words in their order ("re", "cr" and "caseyr" find Casey Reed). Letters inside a word find
 * nobody: people stand over the files and ↵ takes the first, so "@role" would name Avery Cole where
 * roles.md is meant. Those whose name begins with it come first.
 */
export function findNames<T extends { name: string }>(typed: string, names: readonly T[]): T[] {
  const letters = wordsOf(typed).join("");
  if (!letters) return [];
  const found = names.flatMap((item) => {
    const words = wordsOf(item.name);
    // How many of the letters the words so far can begin with.
    let reached = new Set([0]);
    for (const word of words) {
      const further = new Set(reached);
      for (const from of reached) for (let taken = 1; taken <= word.length && letters[from + taken - 1] === word[taken - 1]; taken++) further.add(from + taken);
      reached = further;
    }
    return reached.has(letters.length) ? [{ item, later: words.join("").startsWith(letters) ? 0 : 1 }] : [];
  });
  return found.sort((a, b) => a.later - b.later).map(({ item }) => item);
}

/** A name found in a text, with its "@". */
export interface NameIn<T> {
  start: number;
  end: number;
  item: T;
}

/**
 * The names a text mentions: "@" where a name can start, then one of `names` in full, in any case.
 * The longest wins ("@Sam Taylor" where there is a Sam too). An address such as sam@acme.example
 * holds none, and neither does code.
 */
export function namesIn<T extends { name: string }>(text: string, names: readonly T[]): Array<NameIn<T>> {
  const found: Array<NameIn<T>> = [];
  if (!AT.test(text)) return found;
  const longest = names.filter(({ name }) => name.trim() !== "").sort((a, b) => b.name.length - a.name.length);
  const code = codeBlocks(text);
  for (let at = 0; at < text.length; at++) {
    if (!AT.test(text[at]!) || !startsName(text, at) || code.some(({ start, end }) => at > start && at < end)) continue;
    const item = longest.find(({ name }) => {
      const end = at + 1 + name.length;
      return text.slice(at + 1, end).toLowerCase() === name.toLowerCase() && !GOES_ON.test(text.slice(end, end + 3));
    });
    if (!item) continue;
    found.push({ start: at, end: at + 1 + item.name.length, item });
    at += item.name.length;
  }
  return found;
}
