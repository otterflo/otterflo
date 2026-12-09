// Readable text (contracts/search.md, "Readable text"): what a person sees of a text, with its
// markup taken out, for snippets and answers' passages. The index keeps the text as it is; only
// what is shown changes. Words are never taken out, only the marks around them, so a hit in the
// text is still a hit in what is shown. Framework-free.
import type { DocumentKind } from '../entities/search-document.entity.js';

export type TextFormat = 'markdown' | 'html' | 'json' | 'plain';

const MARKDOWN_FILE = /\.(md|markdown|mdx)$/i;
const HTML_FILE = /\.(html?|xhtml)$/i;
const JSON_FILE = /\.json$/i;

/**
 * How a row's text is written: a file by its name, tasks' descriptions, comments and chat
 * messages in Markdown, a chat's title as it is.
 */
export function formatOf(kind: DocumentKind, name: string | null): TextFormat {
  if (kind === 'task' || kind === 'comment' || kind === 'message' || kind === 'run') return 'markdown';
  if (kind !== 'file' || !name) return 'plain';
  if (MARKDOWN_FILE.test(name)) return 'markdown';
  if (HTML_FILE.test(name)) return 'html';
  if (JSON_FILE.test(name)) return 'json';
  return 'plain';
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', copy: '©', reg: '®', trade: '™', middot: '·', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

/** `&amp;`, `&#39;` and `&#x27;` as the characters they stand for; unknown names stay as they are. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** Blocks whose tags part what is around them; other tags (inline ones) don't. */
const BLOCK_TAGS =
  'address|article|aside|blockquote|body|br|caption|dd|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|title|tr|ul';
const BLOCK_TAG = new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi');
const ANY_TAG = /<\/?[a-z][a-z0-9-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

/**
 * HTML as its words: no comments, scripts, styles or tags; entities decoded. Tags are taken out
 * until none is left, so one hidden inside another (`<<b>i>`) can't come back together. The words
 * are only ever shown as text, never as HTML.
 */
function readableHtml(text: string): string {
  let words = text;
  for (let pass = 0; pass < 8; pass++) {
    const before = words;
    words = words
      .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
      .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
      .replace(/<!doctype[^>]*>/gi, ' ')
      .replace(BLOCK_TAG, '\n')
      .replace(ANY_TAG, '');
    if (words === before) break;
  }
  // What is left of a tag after eight passes is markup still: its opening bracket goes.
  return decodeEntities(words.replace(/<(?=[a-z!/?])/gi, ''));
}

/** A table's divider row: `| --- | :---: |`. */
const TABLE_DIVIDER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const SETEXT = /^\s{0,3}(=+|-+)\s*$/;

/** One line of Markdown, outside code blocks, as its words. Inline code stays as it is written. */
function markdownLine(line: string): string {
  // Inline code is set aside first, so `Array<string>` is never read as a tag. NUL never reaches the index's text.
  const codes: string[] = [];
  let text = line
    .replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_whole, _ticks: string, code: string) => `\u0000${codes.push(code.trim()) - 1}\u0000`)
    // Headings, quotes, list markers and checklist boxes at the start.
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/\s+#+\s*$/, '')
    .replace(/^(\s*>)+\s?/, '')
    .replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, '')
    // Images and links to their words; reference links too.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^)]*\))*(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    // Autolinks before tags: `<https://acme.example>` is an address, not a tag.
    .replace(/<((?:https?|mailto):[^>\s]+)>/gi, '$1');
  text = readableHtml(text);
  // Table rows: their cells, apart.
  if (/^\s*\|.*\|\s*$/.test(text)) {
    text = text
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim())
      .filter(Boolean)
      .join(' · ');
  }
  return (
    text
      // Emphasis and strikethrough marks; the words stay.
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
      .replace(/(?<![\p{L}\p{N}*\\])\*(?=\S)([^*\n]*?\S)\*(?![\p{L}\p{N}*])/gu, '$1')
      .replace(/(?<![\p{L}\p{N}_\\])_(?=\S)([^_\n]*?\S)_(?![\p{L}\p{N}_])/gu, '$1')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
      // Backslash escapes.
      .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1')
      .replace(/\u0000(\d+)\u0000/g, (_whole, index: string) => codes[Number(index)] ?? '')
  );
}

/** Markdown as its words: no front matter, marks, fences, rules or reference definitions. */
function readableMarkdown(text: string): string {
  const body = text.replace(/^﻿?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, '');
  const lines: string[] = [];
  let fence: string | null = null;
  for (const line of body.split(/\r?\n/)) {
    const opened = FENCE.exec(line);
    if (fence) {
      if (opened && opened[1]![0] === fence[0] && opened[1]!.length >= fence.length && !line.trim().slice(opened[1]!.length).trim()) fence = null;
      else lines.push(line);
      continue;
    }
    if (opened) {
      fence = opened[1]!;
      continue;
    }
    if (TABLE_DIVIDER.test(line) && line.includes('-') && line.includes('|')) continue;
    if (RULE.test(line) || SETEXT.test(line)) continue;
    if (/^\s{0,3}\[[^\]]+\]:\s+\S+/.test(line)) continue;
    lines.push(markdownLine(line));
  }
  return lines.join('\n');
}

const JSON_STRING = /"((?:[^"\\\n]|\\.)*)"(\s*:)?/g;

/** JSON as its string values, in order, apart: keys, numbers and punctuation go. */
function readableJson(text: string): string {
  const values: string[] = [];
  for (const match of text.matchAll(JSON_STRING)) {
    if (match[2]) continue;
    let value: string;
    try {
      value = JSON.parse(`"${match[1]}"`) as string;
    } catch {
      value = match[1]!;
    }
    value = value.trim();
    // Data and long unbroken strings (keys, hashes, base64) aren't words to read.
    if (!value || /^data:/i.test(value) || (value.length > 120 && !/\s/.test(value))) continue;
    values.push(value);
  }
  return values.join(' · ');
}

/** `text` as a person reads it (see the table in contracts/search.md, "Readable text"). */
export function readableText(text: string, format: TextFormat): string {
  if (!text) return '';
  let shown: string;
  switch (format) {
    case 'markdown':
      shown = readableMarkdown(text);
      break;
    case 'html':
      shown = readableHtml(text);
      break;
    case 'json':
      shown = readableJson(text);
      break;
    default:
      return text;
  }
  // Lines' own spaces go; blank lines between Markdown's paragraphs stay one, HTML's blocks are lines.
  return shown
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v ]+/g, ' ').trim())
    .join('\n')
    .replace(format === 'markdown' ? /\n{3,}/g : /\n{2,}/g, format === 'markdown' ? '\n\n' : '\n')
    .trim();
}
