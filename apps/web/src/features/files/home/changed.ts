import { byOf, changeEntries, type ChangedThing, type EntryBy, type FilesEntry, type HomeAnswer, type RepoEntry } from "@/features/changes/change-entries";
import { changeTags, type ChangeTag } from "@/features/changes/change-tags";
import { entryWords, happenedWord, type EntryWords } from "@/features/changes/entry-words";
import type { Happened, Thing } from "@/features/changes/what-happened";
import { getNode, type TreeState } from "@/lib/tree/tree-state";
import type { OpenItem } from "@/shell/open-item";
import type { HomeComment } from "./api";
import { homeFileOf, type HomeFile } from "./group";
import type { HomeWithRepos } from "./home-query";

/*
 * "Changed since Friday", as rows (contracts/product-api.md, "Files Home"): what changed in files and
 * repositories, line for line as History has it (features/changes/change-entries.ts), with comments
 * between them, the newest first. Here is what only a row of Home has: its tags, and where it leads.
 * The API leaves out everything the reader can't open, and other people's chats and branches. Plain
 * TypeScript over its answer and the tree, so each rule is tested on its own.
 */

export interface CommentRow {
  kind: "comment";
  key: string;
  /** Its newest comment. */
  at: string;
  by: EntryBy;
  file: HomeFile;
  /** The newest comment, and how many there are. */
  body: string;
  count: number;
  /** Who else commented, each once, the newest first. */
  others: EntryBy[];
}

export type ChangedRow = FilesEntry | RepoEntry | CommentRow;

const timeOf = (iso: string) => Date.parse(iso) || 0;

/** The rows, the newest first. `me` is the reader's id: they are "You". */
export function changedRows(home: HomeAnswer & Pick<HomeWithRepos, "comments">, state: TreeState, me: string): ChangedRow[] {
  const [list] = changeEntries(home, { tree: state, me, joined: true });
  // Home isn't told of changes to routines.
  const entries = list?.entries.filter((entry) => entry.kind !== "routine") ?? [];
  // What changed at the same moment stays in the order it has in History.
  return [...entries, ...commentRows(home.comments, state, me)].sort((a, b) => timeOf(b.at) - timeOf(a.at));
}

// Comments ------------------------------------------------------------------------------------------

/** One row for each thing commented on. They come newest first. */
function commentRows(comments: readonly HomeComment[], state: TreeState, me: string): CommentRow[] {
  const rows = new Map<string, CommentRow>();
  for (const comment of comments) {
    const file = homeFileOf(state, comment);
    if (!file) continue;
    const by = byOf(comment.author, comment.agent, null, me);
    const row = rows.get(file.nodeId);
    if (!row) {
      rows.set(file.nodeId, { kind: "comment", key: `comment:${file.nodeId}`, at: comment.at, by, file, body: comment.body, count: 1, others: [] });
      continue;
    }
    row.count += 1;
    if (![row.by, ...row.others].some((each) => isSame(each, by))) row.others.push(by);
  }
  return [...rows.values()];
}

const isSame = (a: EntryBy, b: EntryBy) => a.userId === b.userId && a.name === b.name && a.agent?.id === b.agent?.id;

// What a row says -----------------------------------------------------------------------------------

/** The one thing a row is about, whose own title is the row's; null for a repository's work and for several files. */
export function thingOfRow(row: ChangedRow): ChangedThing | HomeFile | null {
  if (row.kind === "comment") return row.file;
  return row.kind === "files" && row.things.length === 1 ? row.things[0]! : null;
}

/** What a row is called, as in History. `title` is its file's own, once that is read (./own-title.ts). */
export function rowWords(row: ChangedRow, title: string | null = null): Pick<EntryWords, "title" | "name"> {
  return row.kind === "comment" ? { title: title ?? row.file.title, name: null } : entryWords(row, { title });
}

/** Who a row is by. Several people's comments are one row: "Riley Moore and Sam Taylor", "Riley Moore and 2 others". */
export function rowWho(row: ChangedRow): string {
  if (row.kind !== "comment" || row.others.length === 0) return row.by.text;
  const others = row.others.length === 1 ? row.others[0]!.text : `${row.others.length.toLocaleString("en-US")} others`;
  // "Otterflo, for Riley, and Sam Taylor": it didn't work for both.
  return `${row.by.text}${row.by.agent ? "," : ""} and ${others}`;
}

const TONES: Record<Happened, ChangeTag["tone"]> = { made: "green", changed: "blue", renamed: "blue", moved: "blue", earlier: "blue", back: "blue", restored: "blue", deleted: "red" };

/** What an agent is doing about a row right now: it works on it, or waits for the reader. */
export type AtWork = "working" | "waiting" | null;

/** The tags of a row: `changeTags`', and where nothing was counted, what happened. */
export function rowTags(row: ChangedRow, atWork: AtWork = null): ChangeTag[] {
  if (atWork === "waiting") return changeTags({ waiting: true });
  if (row.kind === "comment") return [{ tone: "gray", text: row.count > 1 ? `${row.count} comments` : "Comment" }];
  if (row.kind === "repo") return changeTags({ merged: row.pullRequest?.state === "merged", changes: { added: row.added, removed: row.removed, files: row.files ?? 0 } });
  const { happened, lines, things } = row;
  return happened !== "deleted" && (lines?.added || lines?.removed) ? changeTags({ changes: { ...lines, files: things.length } }) : [{ tone: TONES[happened], text: happenedWord(happened) }];
}

/** The reader's own chats an agent is in right now, by chat (./at-work.ts). */
export type ChatsAtWork = Readonly<Record<string, "working" | "waiting">>;

export function rowAtWork(row: ChangedRow, me: string, chats: ChatsAtWork): AtWork {
  if (row.kind === "repo") return row.chatId ? (chats[row.chatId] ?? null) : null;
  if (row.kind === "comment" || !row.run) return null;
  if (row.run.state === "waiting") return row.run.person.userId === me ? "waiting" : null;
  return row.run.state === "working" ? "working" : null;
}

// Where a row leads ---------------------------------------------------------------------------------

/** Something in the app, or a page on GitHub. */
export type Leads = { item: OpenItem } | { url: string };

/** What opens a thing. A folder shows in the tree. Null for what is gone. */
export function thingLeads({ nodeId, name, kind, gone }: Pick<Thing, "nodeId" | "name" | "kind" | "gone">): Leads | null {
  return gone ? null : { item: { kind: "node", node: kind === "folder" ? { id: nodeId, name, kind } : { id: nodeId, name } } };
}

/**
 * Where a row leads; null when nothing is left to open. Work in a repository opens the reader's own
 * chat, else its pull request, else the repository's folder. A file opens the file, and several files
 * the chat or the task that changed them, else their folder. What waits for the reader opens where
 * they can answer.
 */
export function rowLeads(row: ChangedRow, state: TreeState, atWork: AtWork = null): Leads | null {
  if (row.kind === "comment") return thingLeads(row.file);
  if (row.kind === "repo") {
    const { chatId, pullRequest, mountId, repo, nodeId, name } = row;
    if (chatId) return { item: { kind: "chat", chat: { id: chatId } } };
    if (pullRequest) return { item: { kind: "pull", mountId, number: pullRequest.number, repo } };
    return nodeId ? { item: { kind: "node", node: { id: nodeId, name, kind: "folder" } } } : null;
  }
  if (row.run && (row.things.length > 1 || atWork === "waiting")) {
    if (row.run.chatId) return { item: { kind: "chat", chat: { id: row.run.chatId } } };
    if (row.run.taskId) return { item: { kind: "task", id: row.run.taskId } };
  }
  const folder = row.folder?.id ? getNode(state, row.folder.id) : undefined;
  if (folder) return { item: { kind: "node", node: { id: folder.id, name: folder.name, kind: "folder" } } };
  const there = row.things.find((thing) => !thing.gone);
  return there ? thingLeads(there) : null;
}
