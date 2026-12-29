// What an agent mentioned in a comment is asked to do (contracts/design.md, "Comments", "Asking an
// agent"): the run is told the file's path, the artboard, the layer and the comment, and asked to
// make the change and answer in the thread with reply_comment. Framework-free.
import type { CommentAnchor } from '../entities/file-comment.entity.js';

/** Earlier comments in the thread the prompt quotes, at most, and how much of each. */
export const THREAD_COMMENTS = 10;
const THREAD_COMMENT_CHARS = 1000;

/** What follows the person's name at the start of every such prompt: it tells one from words the person typed in a chat. */
export const COMMENT_ASKS = ' asked you in a comment on ';

export interface CommentPromptInput {
  /** The person who wrote the comment: the run acts for them. */
  personName: string;
  /** The workspace path of the file or design. */
  path: string;
  design: boolean;
  /** The thread's pin, if any. */
  anchor: CommentAnchor | null;
  /** The comment, with mentions written "@Name". */
  body: string;
  /** Earlier comments in the thread, oldest first, with mentions written "@Name". */
  thread: Array<{ author: string; body: string }>;
  /** The thread's root comment, for reply_comment. */
  threadId: string;
}

/** Text quoted line by line, so nothing in it reads as the prompt's own. */
const quote = (text: string) =>
  text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

const cut = (text: string) => (text.length > THREAD_COMMENT_CHARS ? `${text.slice(0, THREAD_COMMENT_CHARS).trimEnd()}…` : text);

/** Where the comment is pinned, in words: "on artboard k3f9x2ab, layer a1b2c3". */
function placeOf(anchor: CommentAnchor | null): string {
  if (!anchor) return '';
  return anchor.oid ? `, on artboard ${anchor.artboard}, layer ${anchor.oid}` : `, on artboard ${anchor.artboard}`;
}

/** The message that starts the run: the person's comment and what to do with it. */
export function commentPrompt(input: CommentPromptInput): string {
  const where = input.design ? `the design ${input.path}${placeOf(input.anchor)}` : input.path;
  const thread = input.thread.slice(-THREAD_COMMENTS);
  const steps = input.design
    ? [
        `Look at the design first: design_get_info for its artboards and brand kit${input.anchor ? `, then design_get_layers and design_screenshot of artboard ${input.anchor.artboard}` : ''}.`,
        'Make the change the comment asks for with the design tools. Style with the brand kit\'s --brand-* variables.',
        'Check your work with design_screenshot.',
      ]
    : [`Read ${input.path} first.`, 'Make the change the comment asks for.'];
  steps.push(
    `Answer in the thread with reply_comment, with comment "${input.threadId}": say in a sentence or two what you changed, or what you need to know to do it.`,
  );
  return [
    `${input.personName}${COMMENT_ASKS}${where}:`,
    '',
    quote(input.body),
    ...(thread.length ? ['', 'Earlier in the thread, for context:', '', ...thread.map((comment) => quote(`${comment.author}: ${cut(comment.body)}`))] : []),
    '',
    ...steps.map((step, index) => `${index + 1}. ${step}`),
  ].join('\n');
}

/** The new chat's title: "Comment on Social posts". */
export function commentChatTitle(path: string): string {
  const name = path.split('/').filter(Boolean).pop() ?? path;
  const title = `Comment on ${name}`;
  return title.length > 200 ? `${title.slice(0, 199)}…` : title;
}
