// Writes where other people can read, once a run has used its person's own account (decided
// 2026-12-08: sharing someone's private context with others asks first). A run that read Sam's own
// mail asks him before it saves a team file, makes or changes a task or a comment, changes a
// team's or the workspace's Guide, saves a shared skill, posts in a shared chat, starts agents,
// makes a routine or writes on GitHub. Writes that stay his own (his Private, his own Guide layer,
// a chat only he reads) run as before. Memory needs no card: `remember` keeps what such a run
// learned his alone and hidden, whatever scope it names (memory-tools.service.ts, `evidence`), and
// extraction weighs everything a call saw. Framework-free.
import { chatOfPath } from '../../chats/lib/chat-files.js';
import { isMyFilesName } from '../../my-files/lib/my-files.js';
import { teamFolderOf } from './step-places.js';

/** The runner's card before it saves a run's changes in a folder others read (its save-back). */
export const SAVE_SHARED_TOOL = 'save_shared';

/** An account a run drew from that is a person's own: its provider and handle, null once it is gone. */
export interface OwnAccountUsed {
  provider: string | null;
  handle: string | null;
  /** Whose it is, by name; null once it is gone. */
  owner: string | null;
}

/** Where the run works, for the writes whose audience depends on it. */
export interface WriteContext {
  /** A chat run's chat. */
  chatId: string | null;
  /** Whether anyone but the run's person reads that chat. */
  chatShared: boolean;
  /** A task run's task: its posts are that task's comments. */
  taskId: string | null;
}

/** Most a card's details hold (contracts/agent-runs.md, "Approvals"). */
const MAX_DETAILS = 240;

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** "Sam Taylor's own Notion (sam@acme.example)": the first sentence of the card. */
export function ownAccountSentence(used: readonly OwnAccountUsed[], providerName: (provider: string) => string): string {
  const owner = used.find((account) => account.owner)?.owner ?? null;
  const known = [...new Set(used.filter((account) => account.provider && account.handle).map((account) => `${providerName(account.provider!)} (${account.handle})`))];
  if (!known.length) return `This run read ${owner ? `${owner}'s` : "its person's"} own account, since removed.`;
  const list = known.length <= 2 ? known.join(' and ') : `${known.slice(0, -1).join(', ')} and ${known.at(-1)}`;
  return `This run read ${owner ? `${owner}'s` : "its person's"} own ${list}.`;
}

/**
 * Whether a workspace path stays the run's person's own: their Private (by either of its names),
 * or the run's own chat's files while nobody else reads the chat. Anything else (a team folder, a
 * shared chat's files, another chat's) others can read.
 */
function ownPath(path: string, ctx: WriteContext): boolean {
  const top = teamFolderOf(path);
  if (!top) return false;
  if (isMyFilesName(top)) return true;
  const chat = chatOfPath(path);
  if (chat) return chat === ctx.chatId?.toLowerCase() && !ctx.chatShared;
  return false;
}

/** "everyone who can open Sales": who reads a path's folder. */
const readersOf = (path: string) => {
  const top = teamFolderOf(path);
  return top && !chatOfPath(path) ? `everyone who can open ${top}` : 'the people who read it';
};

/** The path tools and the argument (in order of preference) that names where they write. */
const PATH_WRITES: Readonly<Record<string, readonly string[]>> = {
  write_file: ['path'],
  restore_version: ['path'],
  // Without outputPath it writes beside its source.
  convert_document: ['outputPath', 'path'],
  add_comment: ['path'],
  design_create: ['path'],
  design_create_artboard: ['path'],
  design_write_html: ['path'],
  design_update_styles: ['path'],
  design_set_text: ['path'],
  design_rename_nodes: ['path'],
  design_move_nodes: ['path'],
  design_duplicate_nodes: ['path'],
  design_delete_nodes: ['path'],
  design_add_asset: ['path'],
  design_bind_data: ['path'],
  design_unbind: ['path'],
};

/** A task's fields that carry words others read; a status, an assignee or a date carries none. */
const TASK_CONTENT_FIELDS = ['title', 'description', 'comment', 'labels'] as const;

/**
 * What a write would show, and to whom: the card's second sentence ("Saving /Sales/archive.md
 * would show it to everyone who can open Sales."), or null when the call writes nowhere others
 * read (or isn't a write).
 */
export function sharedWriteOf(tool: string, args: Record<string, unknown>, ctx: WriteContext): string | null {
  if (tool === 'generate_image') return imageWriteOf(args, ctx);
  if (Object.hasOwn(PATH_WRITES, tool)) {
    const path = PATH_WRITES[tool]!.map((name) => text(args[name])).find((value): value is string => value !== null) ?? null;
    // No path: it works somewhere the call doesn't say, so it counts as where others read.
    if (!path) return 'It would write where others can read it.';
    if (ownPath(path, ctx)) return null;
    return `${tool === 'add_comment' ? 'Commenting on' : 'Saving'} ${path} would show it to ${readersOf(path)}.`;
  }
  switch (tool) {
    case 'reply_comment':
      return 'Replying to a comment would show it to everyone who can open the file.';
    case 'create_task':
      return `Making a task${text(args.team) ? ` in ${text(args.team)}` : ''} would show it to everyone who can see the task.`;
    case 'update_task':
      return TASK_CONTENT_FIELDS.some((field) => args[field] !== undefined && args[field] !== null)
        ? `Changing ${text(args.id) ?? 'the task'} would show it to everyone who can see the task.`
        : null;
    case 'post_message':
      if (ctx.taskId) return `Posting on ${ctx.taskId} would show it to everyone who can see the task.`;
      return ctx.chatShared ? "Posting in this chat would show it to the chat's other readers." : null;
    case 'update_instructions':
      return text(args.scope) === 'personal' ? null : `Changing the ${text(args.scope) === 'workspace' ? "workspace's" : "team's"} Guide would show it to every agent and person there.`;
    case 'save_skill':
      return text(args.scope) === 'personal' ? null : 'Saving a shared skill would show it to everyone who uses the skill.';
    case 'create_routine':
      return 'A routine would act on it later, where others read what it does.';
    case 'update_routine': {
      // Pausing or resuming carries nothing.
      const changes = Object.keys(args).filter((key) => key !== 'id' && key !== 'state' && args[key] !== undefined);
      return changes.length ? 'Changing a routine would act on it later, where others read what it does.' : null;
    }
    case 'start_helpers':
    case 'message_helper':
      return 'Subagents it starts or messages work in tasks your team sees.';
    case 'open_pull_request':
    case 'comment_on_pull_request':
    case 'reply_to_review_comment':
    case 'resolve_review_thread':
    case 'update_pull_request':
    case 'update_pull_request_branch':
      return 'Writing on GitHub would show it to everyone who can open the repository.';
    default:
      return null;
  }
}

/**
 * generate_image writes in two places: its image at saveTo (without it, the run's own place: a chat
 * run's own files, a task run's folder), and with designId into that design too, as design_add_asset
 * would. Either where others read asks; a designId that isn't a path (a design's id) counts as where
 * others read.
 */
function imageWriteOf(args: Record<string, unknown>, ctx: WriteContext): string | null {
  const shows: string[] = [];
  const saveTo = text(args.saveTo);
  if (saveTo) {
    if (!ownPath(saveTo, ctx)) shows.push(`Saving ${saveTo} would show it to ${readersOf(saveTo)}.`);
  } else if (ctx.chatId) {
    if (ctx.chatShared) shows.push("Saving an image in this chat's files would show it to the people who read the chat.");
  } else {
    shows.push("Saving an image in the task's folder would show it to everyone who can open it.");
  }
  const design = text(args.designId);
  if (design && !design.startsWith('/')) shows.push('Adding it to a design would show it to everyone who can open the design.');
  else if (design && !ownPath(design, ctx)) shows.push(`Adding it to ${design} would show it to ${readersOf(design)}.`);
  return shows.length ? shows.join(' ') : null;
}

/** The card's details: why it asks, then what the write would show. */
export function sharedWriteDetails(reason: string, what: string): string {
  const details = `${reason} ${what}`;
  return details.length > MAX_DETAILS ? `${details.slice(0, MAX_DETAILS - 1).trimEnd()}…` : details;
}
