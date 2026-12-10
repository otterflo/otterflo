// The share-check before a chat run starts agents in a team (contracts/chat-sharing.md,
// "Endpoints", "Before a chat run starts agents"; contracts/agent-swarms.md, "A private chat
// starting team tasks"). A helper's task is a share of the lead's context with the helper's team:
// the lead's instructions are written into a task file everyone who opens the team's folder reads.
// So when the chat used something one of them couldn't open, the start always asks, and its card
// says what and to whom. A folder the chat only listed (its workspace map) counts too, since
// folder names can be sensitive; the card says it was listed. Framework-free.
import { hiddenRoots, type Reader } from './hidden-parts.js';
import { hiddenAccounts, type PluginReader } from './plugin-uses.js';
import { hiddenUses, sourceNames, type SourceReader, type SourceUse } from './source-uses.js';

/** One team the call starts agents in, where someone couldn't open something the chat used. */
export interface HelperShareTeam {
  teamId: string;
  name: string;
  /** How many of the call's tasks go in the team. */
  tasks: number;
  /** How many of the people who can open its folder couldn't open something the chat used. */
  people: number;
  /** What they couldn't open: folders ("/Finance", "this chat's files", "Alex Morgan's files"). */
  folders: string[];
  /** Of `folders`, those the chat only listed: its workspace map showed them, and nothing else of it used them. */
  listed: string[];
  /** Data sources the chat looked at more openly than they may see, by name. */
  dataSources: string[];
  /** App accounts the chat used that they couldn't, by handle. */
  plugins: string[];
}

/** `HelperShareCheckService.check`'s answer, which the `start_helpers` gate reads. */
export interface HelperShareCheck {
  /** The call must ask, whatever its rule and the run's mode (Off still holds). */
  ask: boolean;
  /** The teams where someone couldn't open something, in the order the call first names them. */
  teams: HelperShareTeam[];
  /** The start card's line, or null when it doesn't ask. */
  words: string | null;
}

/** No check, or nothing hidden from anyone: the call follows its rule. */
export const SHARED_NOTHING: HelperShareCheck = { ask: false, teams: [], words: null };

/** What a chat used so far: folders, data source looks (one list per part), app accounts. */
export interface ChatUsed {
  roots: readonly string[];
  /** Of `roots`, the ones the chat only listed: its workspace map (ChatUsesService.listedOnly). */
  listed?: ReadonlySet<string>;
  looks: readonly SourceUse[][];
  accounts: readonly string[];
}

/** One person's readers of folders, data sources and app accounts, as they are now. */
export interface PersonReaders {
  roots: Reader;
  sources: SourceReader;
  plugins: PluginReader;
}

/** What of the chat's uses one person couldn't open, by name. */
export interface PersonHidden {
  folders: string[];
  /** Of `folders`, those the chat only listed. Left out: none. */
  listed?: string[];
  dataSources: string[];
  plugins: string[];
}

/** What of the chat's uses a person couldn't open. `folderName` says how a folder is named ("/Finance"). */
export function hiddenFrom(used: ChatUsed, readers: PersonReaders, folderName: (rootId: string) => string): PersonHidden {
  const looks = used.looks.flatMap((part) => hiddenUses(part, readers.sources));
  const roots = hiddenRoots(used.roots, readers.roots);
  return {
    folders: [...new Set(roots.map(folderName))],
    listed: [...new Set(roots.filter((rootId) => used.listed?.has(rootId)).map(folderName))],
    dataSources: sourceNames(looks, readers.sources),
    plugins: [...new Set(hiddenAccounts(used.accounts, readers.plugins).map((id) => readers.plugins.nameOf(id)))],
  };
}

/** A team's share: how many of its people couldn't open something, and what. Null when nothing is hidden from anyone in it. */
export function teamShare(team: { teamId: string; name: string; tasks: number }, people: readonly PersonHidden[]): HelperShareTeam | null {
  const hiding = people.filter((person) => person.folders.length || person.dataSources.length || person.plugins.length);
  if (!hiding.length) return null;
  const all = (pick: (person: PersonHidden) => string[]) => [...new Set(hiding.flatMap(pick))];
  return {
    ...team,
    people: hiding.length,
    folders: all((person) => person.folders),
    listed: all((person) => person.listed ?? []),
    dataSources: all((person) => person.dataSources),
    plugins: all((person) => person.plugins),
  };
}

/** The answer for these teams: it asks when any of them has someone something is hidden from. */
export function shareCheckOf(teams: ReadonlyArray<HelperShareTeam | null>): HelperShareCheck {
  const hiding = teams.filter((team): team is HelperShareTeam => team !== null);
  return hiding.length ? { ask: true, teams: hiding, words: shareWords(hiding) } : SHARED_NOTHING;
}

/** The most names a line lists before "and 2 more". */
const LISTED = 4;

/** "A", "A and B", "A, B and C", "A, B, C, D and 2 more". */
export function listWords(names: readonly string[]): string {
  const shown = names.slice(0, LISTED);
  const more = names.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more`;
  if (shown.length <= 1) return shown[0] ?? '';
  return `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/**
 * The start card's line (contracts/agent-swarms.md, "A private chat starting team tasks"): "This
 * chat used /Finance and sam@acme.example, which some of Sales can't open. Everyone on Sales will
 * see these 3 tasks and what the subagents do on them." When all it holds against them is
 * folders the chat only listed (its workspace map), it says so: "This chat listed the workspace's
 * folders, including some Sales can't open. …"; with both, the used ones by name, then the listing.
 * Screens never say "helper".
 */
export function shareWords(teams: readonly HelperShareTeam[]): string | null {
  const tasks = teams.reduce((sum, team) => sum + team.tasks, 0);
  return sharedWords(teams, tasks === 1 ? 'this task and what the subagent does on it' : `these ${tasks} tasks and what the subagents do on them`);
}

/**
 * The line of a card for `message_helper` (contracts/agent-swarms.md, "message_helper"): a message
 * to a subagent is a share of the chat's context with its team too, which reads it in the
 * subagent's run. "This chat used /Finance, which some of Sales can't open. Everyone on Sales will
 * see this message and what the subagent does with it."
 */
export function messageShareWords(teams: readonly HelperShareTeam[]): string | null {
  return sharedWords(teams, 'this message and what the subagent does with it');
}

function sharedWords(teams: readonly HelperShareTeam[], what: string): string | null {
  if (!teams.length) return null;
  const listed = new Set(teams.flatMap((team) => team.listed));
  const used = [...new Set(teams.flatMap((team) => [...team.folders.filter((folder) => !listed.has(folder)), ...team.dataSources, ...team.plugins]))];
  const names = listWords(teams.map((team) => team.name));
  const everyone = `Everyone on ${names} will see ${what}.`;
  if (!used.length) return `This chat listed the workspace's folders, including some ${names} can't open. ${everyone}`;
  if (!listed.size) return `This chat used ${listWords(used)}, which some of ${names} can't open. ${everyone}`;
  return `This chat used ${listWords(used)}, which some of ${names} can't open, and listed the workspace's folders, including others they can't open. ${everyone}`;
}
