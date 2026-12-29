import type { ReactNode } from "react";

/*
 * Light coloring for code that is read, not edited: known words, strings, numbers and comments, for the
 * C-like languages repositories mostly hold. One line at a time: a string that goes on over several shows
 * plain past its first, and a comment only where its lines start with a star.
 */

const KEYWORDS = new Set(
  "import from export default function const let var return type interface as if else for while do switch case break continue new await async class extends implements throw try catch finally typeof instanceof in of void null undefined true false this super yield enum public private protected readonly static package func go defer struct fn pub use mod impl match self def elif lambda with".split(
    " ",
  ),
);

export type TokenKind = "keyword" | "string" | "number" | "call" | "comment" | "plain";

const TOKEN = /(\/\/.*$|#(?!\[).*$|\/\*.*?(?:\*\/|$)|^\s*\*(?=[\s/]|$).*$|<!--.*?(?:-->|$))|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(\b\d[\d_.]*\b)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z_$][\w$]*)/g;

/** A line as colored tokens. */
export function tokenize(line: string): Array<{ kind: TokenKind; text: string }> {
  const tokens: Array<{ kind: TokenKind; text: string }> = [];
  let last = 0;
  for (const match of line.matchAll(TOKEN)) {
    const index = match.index ?? 0;
    if (index > last) tokens.push({ kind: "plain", text: line.slice(last, index) });
    const [text, comment, string, number, call, word] = match;
    const kind: TokenKind = comment
      ? "comment"
      : string
        ? "string"
        : number
          ? "number"
          : call
            ? KEYWORDS.has(call)
              ? "keyword"
              : "call"
            : word && KEYWORDS.has(word)
              ? "keyword"
              : "plain";
    tokens.push({ kind, text });
    last = index + text.length;
  }
  if (last < line.length) tokens.push({ kind: "plain", text: line.slice(last) });
  return tokens;
}

/** Known words and what is written out have a color of their own. Calls and names stay the text color, so that a change's green and red are the loudest. */
const TONE: Record<TokenKind, string | undefined> = {
  keyword: "text-code-keyword",
  string: "text-code-value",
  number: "text-code-value",
  call: undefined,
  comment: "text-muted-foreground",
  plain: undefined,
};

/** A line as colored spans. */
export function highlight(line: string): ReactNode {
  if (!line) return " ";
  return tokenize(line).map((token, index) =>
    TONE[token.kind] ? (
      <span key={index} className={TONE[token.kind]}>
        {token.text}
      </span>
    ) : (
      token.text
    ),
  );
}
