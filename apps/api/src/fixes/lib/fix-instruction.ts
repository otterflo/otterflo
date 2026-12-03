// What a fix run is asked to do (contracts/agent-runs.md, "Fix with agent"): the file's path, the
// problem in the reader's words, the format's rules for that kind of file, the last good version's
// text when there is one, and how to go about it. Framework-free.
import type { FixKind } from './file-problems.js';

/** A fix run's whole time: 2 minutes. */
export const FIX_MAX_MINUTES = 2;

/** The most of the last good version the instruction carries. */
export const LAST_GOOD_CHARS = 20_000;

/** A file that reads as broken, and what the fix run gets to go on. */
export interface FileProblem {
  kind: FixKind;
  path: string;
  nodeId: string;
  rootId: string;
  /** The version that reads as broken. */
  version: number;
  /** What's wrong, in the reader's words: the task's `error`, the design's checks. */
  problem: string;
  /** The newest earlier version that read cleanly, when there is one. */
  lastGood: { version: number; text: string } | null;
}

/** The rules of each kind of file, as the agent needs them to write one that reads. */
export const FORMAT_RULES: Record<FixKind, string[]> = {
  task: [
    'A task file is Markdown in a tasks/ folder. It starts with front matter between two lines of ---, one "key: value" per line, then the description.',
    'Keys: id (the team key and a number, such as MKT-12), title, status (backlog, todo, in_progress, in_review, done or canceled), priority (urgent, high, medium, low or none), assignee (user:<id> or agent:<id>), reviewer (user:<id>), labels (a list such as [launch, web]), due (a date such as 2026-12-15) and design (a workspace path).',
    'Quote a value that holds a colon. Keep keys Otterflo doesn\'t know as they are.',
  ],
  project: [
    'project.md describes the project whose folder holds it. It starts with front matter between two lines of ---, one "key: value" per line, then any text.',
    'Keys: name (the folder\'s name), status (backlog, planned, in_progress, paused, completed or canceled), lead (user:<id>) and target_date (a date such as 2026-12-15).',
    'Quote a value that holds a colon. Keep keys Otterflo doesn\'t know as they are.',
  ],
  design: [
    'design.json is one JSON object, at most 256 KB: {"format": 1, "order": [artboard ids], "brandKit": a workspace path or null, "template": a name, "bindings": {}}.',
    '"order" lists the artboards\' ids (8 lowercase letters and digits, as their files in artboards/ are named) in the order people see them. Keep keys Otterflo doesn\'t know as they are.',
  ],
  artboard: [
    'An artboard is one HTML file holding exactly one root element: <div data-artboard data-oid="…" data-name="…" style="width: …px; height: …px; …">, with every element inside it.',
    'Elements: div, span, p, h1 to h6, strong, em, b, i, u, s, small, sup, sub, br, hr, ul, ol, li, img, figure, figcaption, section, header, footer, main, article, aside, nav, blockquote, button, label, table, thead, tbody, tr, th, td, and SVG shapes. Never script, style, iframe, form, input, video, audio, canvas, link or a.',
    'Attributes: data-oid, data-name and style on any element; data-artboard, data-preset, data-x and data-y on the root; data-bind inside it; src and alt on img; width and height on img and svg. No event handlers, class, id (outside SVG) or href.',
    'Images and url(…) in styles point only at ../assets/<name>. position is static, relative or absolute. var() names only --brand-* variables. Colors and fonts come from the brand kit: use its var(--brand-…) variables.',
  ],
};

/** Fenced text that can't end its fence early. */
function fenced(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/** The fix run's instruction. */
export function fixInstruction(problem: FileProblem): string {
  const parts = [
    `Fix the file ${problem.path}. Otterflo can't read it as it is.`,
    `What's wrong: ${problem.problem}`,
    ['The rules for this kind of file:', ...FORMAT_RULES[problem.kind].map((rule) => `- ${rule}`)].join('\n'),
  ];
  if (problem.lastGood) {
    const text = problem.lastGood.text.length > LAST_GOOD_CHARS ? `${problem.lastGood.text.slice(0, LAST_GOOD_CHARS)}\n…` : problem.lastGood.text;
    parts.push(`Its last version that read cleanly was version ${problem.lastGood.version}:\n\n${fenced(text)}`);
  }
  parts.push(
    [
      `Read ${problem.path} with read_file, then save it once with write_file, passing the version you read as baseVersion. You can change only this file.`,
      'Keep what the person meant. Change nothing that isn\'t broken.',
      'If it can\'t be fixed, change nothing and say why in one sentence.',
      'Nobody answers questions during this run. End with one short sentence: what you fixed, or why it can\'t be fixed.',
    ].join(' '),
  );
  return parts.join('\n\n');
}
