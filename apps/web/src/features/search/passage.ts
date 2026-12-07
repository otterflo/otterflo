/*
 * The cited passage in the preview (W140, idea 4): the passage the answer read, or a result's
 * snippet, found in the rendered source by its words and highlighted, whatever the markup around
 * them (contracts/search.md, "The web app"). The words come from readable text, so they run in
 * the same order as the page shows them.
 */

const WORD = /[\p{L}\p{N}]+/gu;

/** A text's words, lower case, as the matcher compares them. */
export function passageWords(text: string): string[] {
  return (text.normalize("NFC").toLowerCase().match(WORD) ?? []).slice(0, 400);
}

/**
 * The longest run of the passage's words, in order, in the page's words: where it starts in the
 * page and how many words it is. Null under `min` words (the passage isn't there).
 */
export function longestRun(page: readonly string[], passage: readonly string[], min = Math.min(3, passage.length)): { start: number; length: number } | null {
  if (!page.length || !passage.length) return null;
  let best = { start: -1, length: 0 };
  // Classic longest common run, one row at a time.
  let previous = new Uint16Array(passage.length + 1);
  let current = new Uint16Array(passage.length + 1);
  for (let i = 1; i <= page.length; i++) {
    for (let j = 1; j <= passage.length; j++) {
      const run = page[i - 1] === passage[j - 1] ? Math.min(previous[j - 1]! + 1, 65_000) : 0;
      current[j] = run;
      if (run > best.length) best = { start: i - run, length: run };
    }
    [previous, current] = [current, previous];
    current.fill(0);
  }
  return best.length >= Math.max(1, min) ? best : null;
}

/** Where a passage is in a page's text pieces (its text nodes, in order): from a piece and offset to another. */
export interface PieceRange {
  start: { piece: number; offset: number };
  end: { piece: number; offset: number };
}

/**
 * The passage in a page given as its text pieces, in order: the run of its words the page has
 * longest, from the start of its first word to the end of its last. Null when it isn't there.
 */
export function pieceRange(pieces: readonly string[], passage: string): PieceRange | null {
  const placed: Array<{ word: string; piece: number; start: number; end: number }> = [];
  pieces.forEach((text, piece) => {
    const lower = text.normalize("NFC").toLowerCase();
    // Offsets of the normalized text are the piece's own only when normalizing changes nothing, as for most text.
    if (lower.length !== text.length || placed.length > 50_000) return;
    for (const match of lower.matchAll(WORD)) placed.push({ word: match[0], piece, start: match.index, end: match.index + match[0].length });
  });
  const run = longestRun(
    placed.map((each) => each.word),
    passageWords(passage),
  );
  if (!run) return null;
  const first = placed[run.start]!;
  const last = placed[run.start + run.length - 1]!;
  return { start: { piece: first.piece, offset: first.start }, end: { piece: last.piece, offset: last.end } };
}

/** The range of `root` that shows the passage, or null when it isn't there. */
export function passageRange(root: Element, passage: string): Range | null {
  const nodes: Text[] = [];
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  const found = pieceRange(
    nodes.map((node) => node.data),
    passage,
  );
  if (!found) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(nodes[found.start.piece]!, found.start.offset);
  range.setEnd(nodes[found.end.piece]!, found.end.offset);
  return range;
}

const HIGHLIGHT = "search-passage";

interface HighlightRegistry {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
}

/** Highlights a range (the CSS Custom Highlight API, styled by `::highlight(search-passage)`), or nothing where it isn't there. */
export function showPassage(range: Range | null): void {
  const registry = (globalThis.CSS as unknown as { highlights?: HighlightRegistry } | undefined)?.highlights;
  const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!registry || !Highlight) return;
  if (range) registry.set(HIGHLIGHT, new Highlight(range));
  else registry.delete(HIGHLIGHT);
}
