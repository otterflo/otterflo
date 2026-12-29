// What an approval card says for a tool call the MCP server holds: a short title ("Save
// plan.md") and one plain sentence ("OpenCode wants to save /General/plan.md."). The runner words
// the cards it makes the same way. A card's input, secrets removed and cut to 64 KiB, is
// @otterflo/policy's `redactInput`, the rule every card and step follows (packages/policy). Everything
// here is stored in run events, so it goes through safe-text: Postgres refuses NUL and half an
// emoji. Framework-free.
import { oneLine } from '../../common/lib/quoted-text.js';
import { clipText } from '../../common/lib/safe-text.js';

type Args = Record<string, unknown>;

/**
 * In characters. Each is at most two UTF-16 units, so titles stay under the run event's 200
 * and details under its 500, and nothing cuts them again.
 */
const MAX_TITLE = 80;
const MAX_DETAILS = 240;

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const num = (value: unknown): number | null => (Number.isFinite(value) ? (value as number) : null);
const title = (text: string) => clipText(text, MAX_TITLE);

/** "/General/notes/Q4 roadmap.md" → "Q4 roadmap.md". */
function fileName(path: string | null): string {
  if (!path || path === '/') return 'the team folders';
  return path.split('/').filter(Boolean).at(-1) ?? path;
}

/** "write_file" → "Write file". */
function humanize(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}

export function approvalTitle(tool: string, args: Args): string {
  const path = str(args.path);
  switch (tool) {
    case 'write_file':
      return title(`Save ${fileName(path)}`);
    case 'restore_version':
      return title(`Restore ${fileName(path)} to version ${num(args.version) ?? '?'}`);
    case 'read_file':
      return title(`Read ${fileName(path)}`);
    case 'list_files':
      return title(path && path !== '/' ? `List ${fileName(path)}` : 'List the team folders');
    case 'search_files':
      return title(`Search for "${str(args.query) ?? ''}"`);
    case 'list_versions':
      return title(`List versions of ${fileName(path)}`);
    case 'create_task':
      return title(`Create task "${str(args.title) ?? 'untitled'}"`);
    case 'update_task':
      return title(`Update task ${str(args.id) ?? ''}`.trim());
    case 'get_task':
      return title(`Read task ${str(args.id) ?? ''}`.trim());
    case 'read_document':
      return title(`Read ${fileName(path)}`);
    case 'convert_document':
      return title(`Save ${fileName(str(args.outputPath))}`);
    // contracts/model-routing.md, "Images".
    case 'generate_image':
      return title(str(args.saveTo) ? `Make an image: ${fileName(str(args.saveTo))}` : 'Make an image');
    case 'delete_chat':
      return 'Delete a chat';
    case 'update_chat':
      return args.archived === true ? 'Archive a chat' : args.pinned === true ? 'Pin a chat' : 'Change a chat in your lists';
    case 'list_tasks':
      return 'List tasks';
    case 'next_task':
      return 'Find the next task';
    // Skills (contracts/skills.md, "The `skill` rule", "MCP tools for changes").
    case 'use_skill':
      return title(`Use the ${str(args.skill) ?? 'a'} skill?`);
    case 'list_skills':
      return 'Look through the skills';
    case 'save_skill':
      return title(str(args.skill) ? `Change the ${str(args.skill)} skill` : `Save the ${str(args.title) ?? 'new'} skill`);
    case 'delete_skill':
      return title(`Delete the ${str(args.skill) ?? 'a'} skill`);
    default:
      return title(humanize(tool));
  }
}

/** What a card says, when a tool words it from more than its input. */
export interface CardText {
  title: string;
  details: string;
}

/** The chat a delete_chat card is about, as the person it asks sees it. */
export interface DeleteChatFacts {
  /** Null: "New chat". */
  title: string | null;
  /** False when the chat isn't shared with them (an owner or admin): its title stays hidden. */
  readable: boolean;
  creatorName: string;
  /** People it is shared with, not counting its creator. */
  memberCount: number;
}

/**
 * delete_chat's card (contracts/product-api.md, "Pin, archive and delete"): which chat, by its
 * title (or "a chat by <creator> you can't open"), and who else loses it.
 */
export function deleteChatCard(agentName: string, chat: DeleteChatFacts): CardText {
  const name = chat.readable ? `“${chat.title?.trim() || 'New chat'}”` : `a chat by ${chat.creatorName} you can't open`;
  const people = chat.memberCount === 1 ? '1 person' : `${chat.memberCount} people`;
  return {
    title: title(`Delete ${name}${chat.memberCount ? `, shared with ${people}` : ''}`),
    details: clipText(
      chat.memberCount
        ? `${agentName} wants to delete ${name} for everyone: it's shared with ${people}. It can't be undone.`
        : `${agentName} wants to delete ${name}. It isn't shared with anyone. It can't be undone.`,
      MAX_DETAILS,
    ),
  };
}

/** The artboard a design_delete_nodes card is about. */
export interface DeleteArtboardFacts {
  artboard: string;
  design: string;
  /** The folder the design is in. */
  folder: string;
}

/** Marks that don't show and turn the text around them. */
const TURNS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** What people named, on one line and without those marks. */
const plain = (name: string) => oneLine(name).replace(TURNS, '');

/** A name people gave a thing, to go between a card's quotes: with nothing that ends the quote early. */
const inQuotes = (name: string) => plain(name).replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

/**
 * design_delete_nodes' card for a whole artboard (contracts/design.md, "Agents: the design tools"):
 * which artboard, of which design, and where. The title names both, for the lists and the terminal
 * that show it alone.
 */
export function deleteArtboardCard(agentName: string, facts: DeleteArtboardFacts): CardText {
  const artboard = inQuotes(facts.artboard) || 'Artboard';
  const design = inQuotes(facts.design);
  // What the title's own words leave for the two names: half each, or what the other doesn't need.
  const room = MAX_TITLE - 'Delete the artboard “” from “”'.length;
  const share = (other: string) => Math.max(Math.floor(room / 2), room - Array.from(other).length);
  return {
    title: `Delete the artboard “${clipText(artboard, share(design))}” from “${clipText(design, share(artboard))}”`,
    details: clipText(
      `${agentName} wants to delete the whole artboard “${clipText(artboard, 50)}”, with everything on it, from the design “${clipText(design, 50)}” in ${plain(facts.folder)}.`,
      MAX_DETAILS,
    ),
  };
}

export function approvalDetails(agentName: string, tool: string, args: Args): string {
  const path = str(args.path);
  const sentence = (() => {
    switch (tool) {
      case 'write_file':
        return `${agentName} wants to save ${path ?? 'a file'}.`;
      case 'restore_version':
        return `${agentName} wants to restore ${path ?? 'a file'} to version ${num(args.version) ?? '?'}.`;
      case 'create_task':
        return `${agentName} wants to create the task "${str(args.title) ?? 'untitled'}".`;
      case 'update_task':
        return `${agentName} wants to update ${str(args.id) ?? 'a task'}.`;
      case 'convert_document':
        return `${agentName} wants to save ${str(args.outputPath) ?? 'a file'}, made from ${path ?? 'a file'}.`;
      case 'generate_image':
        return `${agentName} wants to make an image (it costs a few cents)${str(args.saveTo) ? ` and save it as ${str(args.saveTo)}` : ''}${str(args.designId) ? ` and add it to the design ${str(args.designId)}` : ''}: "${clipText(str(args.prompt) ?? '', 120)}".`;
      case 'delete_chat':
        return `${agentName} wants to delete a chat for everyone it's shared with. It can't be undone.`;
      case 'use_skill':
        return "It loads the skill's instructions.";
      case 'save_skill':
        return `${agentName} wants to ${str(args.skill) ? `change the ${str(args.skill)} skill` : `save a skill: ${str(args.title) ?? 'untitled'}`}. ${str(args.reason) ?? ''}`.trim();
      case 'delete_skill':
        return `${agentName} wants to delete the ${str(args.skill) ?? ''} skill: its folder goes to Files' trash, where it can be restored. ${str(args.reason) ?? ''}`.trim();
      default:
        return `${agentName} wants to use ${humanize(tool)}.`;
    }
  })();
  return clipText(sentence, MAX_DETAILS);
}
