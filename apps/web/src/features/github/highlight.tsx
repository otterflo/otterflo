import type { ReactNode } from "react";

/*
 * Light coloring for code at a branch (W114b): keywords, strings, numbers, calls and comments, for
 * the C-like languages repos mostly hold. One line at a time, so a string or comment that spans
 * lines shows plain past its first line: good enough for reading, never for editing.
 */

const KEYWORDS = new Set(
  "import from export default function const let var return type interface as if else for while do switch case break continue new await async class extends implements throw try catch finally typeof instanceof in of void null undefined true false this super yield enum public private protected readonly static package func go defer struct fn pub use mod impl match self def elif lambda with".split(
    " ",
  ),
);

export type TokenKind = "keyword" | "string" | "number" | "call" | "comment" | "plain";

const TOKEN = /(\/\/.*$|#(?!\[).*$)|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(\b\d[\d_.]*\b)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z_$][\w$]*)/g;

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

const TONE: Record<TokenKind, string | undefined> = {
  keyword: "text-[#2f3fbf] dark:text-[#9aa8ff]",
  string: "text-[#0f7b3f] dark:text-[#7ccf9a]",
  number: "text-[#b4540a] dark:text-[#f0a36b]",
  call: "text-[#1f6fb2] dark:text-[#7cb8ef]",
  comment: "text-muted-foreground italic",
  plain: undefined,
};

// Diffs (contracts/git-changes.md, boards G1 to G3): keywords in violet, strings and numbers in
// brown, calls and names in ink, comments muted, so the green and red rows stay the loudest color.
const DIFF_TONE: Record<TokenKind, string | undefined> = {
  keyword: "text-[#6D35C9] dark:text-[#b69cf0]",
  string: "text-[#9A5B13] dark:text-[#e0b27a]",
  number: "text-[#9A5B13] dark:text-[#e0b27a]",
  call: undefined,
  comment: "text-muted-foreground",
  plain: undefined,
};

/** A line as colored spans: a repo's file at a branch (`code`), or a diff's line (`diff`). */
export function highlight(line: string, palette: "code" | "diff" = "code"): ReactNode {
  if (!line) return " ";
  const tones = palette === "diff" ? DIFF_TONE : TONE;
  return tokenize(line).map((token, index) =>
    tones[token.kind] ? (
      <span key={index} className={tones[token.kind]}>
        {token.text}
      </span>
    ) : (
      token.text
    ),
  );
}
