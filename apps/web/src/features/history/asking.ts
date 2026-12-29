import { taskFileParts } from "@/features/chats/change-rows";
import type { About } from "@/features/chats/beside/about";
import type { ChangedThing, ChangeEntry } from "@/features/changes/change-entries";
import type { Picture } from "@/features/changes/picture-of";
import { aboutChange } from "@/features/design/about-design";
import { projectFolderOf } from "@/features/design/designs/panel-groups";
import { changedFiles } from "@/features/design/history/design-changes";
import { isTaskFilePath } from "@/features/files/display-name";
import type { MessageAboutPart } from "@/lib/api/types";
import { clockTime } from "@/lib/time";
import { getNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * What a question about a line of History is about: the thing by the id its own kind has, and as a part
 * of it this one change, so that the agent knows which version is meant. It goes to the chat on screen,
 * else to the reader's own chat the change came from, else to a new one that works in the thing's folder.
 */

export interface Asking {
  about: About;
  /** The reader's own chat it came from. */
  chatId: string | null;
  /** The folder a new chat works in: a project's, else the team folder. */
  focusId: string | null;
}

/** What is known of a line once it was read. */
export interface Said {
  /** What it is called. */
  title: string;
  /** The words that came with it (`wordsIn`). */
  text?: string;
  /** "Today, 8:49 AM". */
  when: string;
  /** The reader can have it changed, not only ask about it. */
  canChange: boolean;
}

interface Context {
  tree: TreeState;
  rootOfTeam: (teamId: string) => string | null;
}

/** A message names at most ten parts. */
const MOST = 10;

/** Null: there is nothing to ask about, as for what is gone. `thing`: one of several in the line. */
export function askingOf(entry: ChangeEntry, said: Said, { tree, rootOfTeam }: Context, thing?: ChangedThing): Asking | null {
  const about = aboutOf(entry, said, thing);
  if (!about) return null;
  const placeholder = said.canChange ? "Ask for a change" : "Ask about this change";
  const asked = { about: { ...about, label: said.title, placeholder } };
  if (entry.kind === "routine") return { ...asked, chatId: entry.changes[0]?.chatId ?? null, focusId: rootOfTeam(entry.teamId) };
  if (entry.kind === "repo") return { ...asked, chatId: entry.chatId, focusId: folderToWorkIn(tree, entry.nodeId) ?? rootOfTeam(entry.teamId) };
  return { ...asked, chatId: entry.run?.chatId ?? null, focusId: folderToWorkIn(tree, (thing ?? entry.things[0])?.nodeId) ?? entry.rootId };
}

/** Whether there is something to ask about: not for what is gone. */
export const canAskAbout = (entry: ChangeEntry, thing?: ChangedThing): boolean => aboutOf(entry, { title: "", when: "", canChange: false }, thing) !== null;

function aboutOf(entry: ChangeEntry, said: Said, thing: ChangedThing | undefined): Omit<About, "label"> | null {
  const label = (name: string) => `${name}, ${clockTime(entry.at)}`;
  if (entry.kind === "routine") return { kind: "routine", id: entry.routine.id, parts: [{ kind: "version", id: String(entry.changes[0]?.version ?? ""), label: said.title }] };
  if (entry.kind === "repo") {
    const parts: MessageAboutPart[] = [{ kind: "change", label: label(entry.name) }];
    return entry.pullRequest ? { kind: "pull", id: `${entry.mountId}/${entry.pullRequest.number}`, parts } : { kind: "branch", id: entry.branchId, parts };
  }
  const one = thing ?? (entry.things.length === 1 ? entry.things[0] : undefined);
  if (one) return aboutThing(one, said, label);
  const there = entry.things.filter(({ gone }) => !gone);
  const parts = there.slice(0, MOST).map(({ nodeId, title }): MessageAboutPart => ({ kind: "file", id: nodeId, label: title }));
  if (entry.folder?.id && there.length > 0) return { kind: "node", id: entry.folder.id, parts };
  return entry.run?.chatId ? { kind: "chat", id: entry.run.chatId, parts } : null;
}

function aboutThing(thing: ChangedThing, { title, text, when }: Said, label: (name: string) => string): Omit<About, "label"> | null {
  const { kind, nodeId, name, path, gone, changes } = thing;
  if (gone) return null;
  if (kind === "design") return aboutChange({ id: nodeId }, { title, when, files: changedFiles({ things: [thing] }, new Map()) });
  const change = changes.find((each) => each.nodeId === nodeId && each.to !== null);
  const parts: MessageAboutPart[] = [
    { kind: "change", label: label(name), ...(change?.to ? { version: change.to } : {}), ...(change?.from ? { fromVersion: change.from } : {}), ...(text ? { text } : {}) },
  ];
  const task = kind === "file" && isTaskFilePath(path) ? taskFileParts(name) : null;
  return task ? { kind: "task", id: task.key, parts } : { kind: "node", id: nodeId, parts };
}

function folderToWorkIn(tree: TreeState, nodeId: string | null | undefined): string | null {
  const node = nodeId ? getNode(tree, nodeId) : undefined;
  return node ? (projectFolderOf(tree, node)?.id ?? node.rootId) : null;
}

/** The words that came with a change, as far as its picture has them. */
export function wordsIn(picture: Picture | null): string | undefined {
  const added = <Marked extends { mark?: string }>(all: readonly Marked[]) => all.filter(({ mark }) => mark === "added");
  const words = (() => {
    switch (picture?.kind) {
      case "words":
        return "parts" in picture ? added(picture.parts).map(({ text }) => text.trim()) : [picture.after];
      case "lines":
        return added(picture.lines).map(({ text }) => text);
      case "rows":
        return picture.rows
          .filter(({ mark, cells }) => mark === "added" || cells.some((cell) => typeof cell !== "string"))
          .map(({ cells }) => cells.map((cell) => (typeof cell === "string" ? cell : cell.after)).join(" | "));
      default:
        return [];
    }
  })();
  return words.join("\n").trim() || undefined;
}
