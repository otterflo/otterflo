import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { isMade, type Change } from "./change";

/*
 * Everything Undo says, in one place. Nobody has to know how it works inside: no versions, no
 * merges, no conflicts.
 */

/** Why something stays as it is. */
export type WhyNot =
  /** The same words, lines, cells or layer were changed again: a page can offer to ask for a change. */
  | "changed later"
  | "moved later"
  /** Not a text, and saved again since. */
  | "whole file"
  | "not there"
  | "deleted"
  | "unreadable"
  | "stays deleted"
  | "not yours to bring back"
  | "no old place"
  | "read only"
  | "agent at work"
  | "not saved yet"
  | "keeps changing"
  /** Nothing was sent. */
  | "offline"
  /** Sent, but nobody knows whether it arrived. */
  | "lost"
  | "name taken"
  | "folder gone"
  | "not empty"
  /** It would be deleted for good. */
  | "no way back"
  | "changed by others"
  /** Anything else, in the service's own words. */
  | "refused";

/** The word for the piece two changes share, by how the file is taken apart. */
export const PIECES = { page: "words", task: "words", text: "lines", json: "lines", csv: "cells", tsv: "cells", artboard: "layer" } as const;

/** What a design or a skill is made of, in a word. */
export type Part = "artboard" | "file" | "folder" | "thing";

export interface Reason {
  why: WhyNot;
  piece?: (typeof PIECES)[keyof typeof PIECES];
  /** Who: the agent at work, the people who changed it. */
  who?: string;
  /** They did it after the question was asked. */
  justNow?: boolean;
  /** The old name that is taken, or words of its own. */
  text?: string;
}

export const listed = (names: readonly string[]) => {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${counted(names.length - 2)} more`] : names;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
};
export const asSentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
const statusWord = (status: string) => taskStatusLabels[status as TaskStatus] ?? status;
const counted = (count: number) => count.toLocaleString("en-US");

/** What it did, what it asks, and the words of its buttons. */
export const say = {
  undid: (name: string) => `Undid it in ${name}`,
  undidPart: (name: string) => `Undid part of it in ${name}`,
  putBack: (name: string) => `Put it back in ${name}`,
  putBackPart: (name: string) => `Put part of it back in ${name}`,
  laterStays: "What was changed after it stays.",
  status: (status: string) => `Its status is ${statusWord(status)} again.`,
  deleted: (name: string) => `Deleted ${name}`,
  isBack: (name: string) => `${name} is back`,
  newName: (name: string) => `Its name is ${name} now, because that one was taken.`,
  isCalled: (name: string) => `It's called ${name} again`,
  isBackIn: (name: string, folder: string) => `${name} is back in ${folder}`,
  isAsItWas: (name: string, when: string) => `${name} is back to how it was ${when}`,
  wasLikeThat: (name: string) => `${name} is like that already`,
  cantTakeBack: (name: string) => `Can't take ${name} back`,
  isGone: "That change is already gone.",
  isThere: "It's back already.",

  many: (back: boolean, done: number, all: number) => `${back ? "Put it back" : "Undid it"} in ${done === all ? "" : `${counted(done)} of `}${counted(all)} files`,
  cant: (back: boolean) => (back ? "Can't put this back" : "Can't undo this"),
  doneAlready: (names: readonly string[], back: boolean) => `${listed(names)} ${names.length > 1 ? "were" : "was"} ${back ? "back" : "undone"} already.`,
  wentOffline: (then: boolean) => (then ? "Then the connection went away." : "The connection went away."),

  putItBack: "Put it back",
  undoAgain: "Undo it again",
  deleteAgain: "Delete it again",
  seeBoth: "See both",

  askDelete: (name: string) => `Delete ${name}?`,
  files: (count: number) => `${counted(count)} files`,
  /** `where`: several files, or the design or the skill they are in. */
  askMany: (where: string, back: boolean) => (back ? `Put this back in ${where}?` : `Undo this in ${where}?`),
  changedSince: (who: string) => `${who} changed it since`,
  goWithIt: (files: number) => (files === 1 ? "The file in it goes with it." : `The ${counted(files)} files in it go with it.`),
  canComeBack: "You can bring it back.",
  cantComeBack: "It can't be brought back.",
  /** `part`: what of a design or a skill gets deleted, when the title names that and no files. */
  someDeleted: (deleted: number, all: number, comeBack: boolean, part: Part | null) => {
    const isOne = deleted === 1;
    const which = part ? `${counted(deleted)} ${part}${isOne ? "" : "s"}` : deleted === all ? "All of them" : `${counted(deleted)} of them`;
    const back = comeBack ? `You can bring ${isOne ? "it" : "them"} back.` : `${isOne ? "It" : "They"} can't be brought back.`;
    return `${which} ${isOne ? "was" : "were"} made here, so ${isOne ? "it gets" : "they get"} deleted. ${back}`;
  },
  delete: "Delete",
  undo: "Undo",
  bringFolderFirst: "The folder it was in was deleted too. Bring that folder back first.",
  tooMany: "It held more than 2,000 files, too many to bring back at once.",
  tooManyToDelete: "It holds more than 2,000 files, too many to bring back later, so it stays.",

  /** A line of the question's list. */
  willDelete: (files: number) => (files === 0 ? "Gets deleted" : files === 1 ? "Gets deleted, with the file in it" : `Gets deleted, with the ${counted(files)} files in it`),
  willComeBack: "Comes back",
  willMove: "Moves back",
  willRename: "Gets its name back",
  willBeStatus: (status: string) => `Status goes back to ${statusWord(status)}`,
  alreadyUndone: "Undone already",

  /** The title when one thing can't be done, by what it was. */
  cantDo: (change: Change, name: string, back: boolean, isRename: boolean) => {
    if (isMade(change)) return `Can't delete ${name}`;
    if (change.kind === "deleted") return `Can't bring ${name} back`;
    if (change.kind === "moved") return isRename ? `Can't rename ${name} back` : `Can't move ${name} back`;
    return back ? `Can't put it back in ${name}` : `Can't undo it in ${name}`;
  },
  notSure: (change: Change, name: string, back: boolean) => {
    if (isMade(change)) return `Not sure ${name} was deleted`;
    if (change.kind === "deleted") return `Not sure ${name} is back`;
    if (change.kind === "moved") return `Not sure ${name} was moved back`;
    return back ? `Not sure it was put back in ${name}` : `Not sure it was undone in ${name}`;
  },
};

/** Each reason three times: under a title that names the file, for several files by name, and as a note in the list. */
export const REASONS: Record<WhyNot, { alone: (reason: Reason) => string; among: (names: string, many: boolean, reason: Reason) => string; note: (reason: Reason) => string }> = {
  "changed later": {
    alone: ({ piece = "words" }) => `Someone changed the same ${piece} later, so this can't be undone by itself.`,
    among: (names) => `${names} changed later`,
    note: () => "Stays: changed later",
  },
  "moved later": {
    alone: () => "Someone renamed or moved it later.",
    among: (names, many) => `${names} ${many ? "were" : "was"} renamed or moved later`,
    note: () => "Stays: renamed or moved later",
  },
  "whole file": {
    alone: () => "Someone saved it again later, and a file like this only goes back as a whole.",
    among: (names) => `${names} changed later`,
    note: () => "Stays: changed later",
  },
  "not there": {
    alone: () => "It isn't there anymore. It was deleted, or moved where you can't open it.",
    among: (names, many) => `${names} ${many ? "aren't" : "isn't"} there anymore`,
    note: () => "Isn't there anymore",
  },
  deleted: {
    alone: () => "It was deleted later. Bring it back first.",
    among: (names, many) => `${names} ${many ? "were" : "was"} deleted later`,
    note: () => "Was deleted later",
  },
  unreadable: {
    alone: () => "What it said before can't be read anymore.",
    among: (names) => `What ${names} said before can't be read anymore`,
    note: () => "Stays: what it said before can't be read",
  },
  "stays deleted": {
    alone: () => "Deleted files can't be brought back here yet.",
    among: (names) => `${names} can't be brought back here yet`,
    note: () => "Can't be brought back here yet",
  },
  // The service answers the same for all it won't bring back. So does this: a reason could give away what someone may not know.
  "not yours to bring back": {
    alone: () => "Someone else may be able to, like whoever deleted it.",
    among: (names) => `You can't bring ${names} back`,
    note: () => "You can't bring it back",
  },
  "no old place": {
    alone: () => "Otterflo doesn't know where it was before.",
    among: (names, many) => `Otterflo doesn't know where ${names} ${many ? "were" : "was"} before`,
    note: () => "Stays: its old place isn't known",
  },
  "read only": {
    alone: () => "You can read it, not change it.",
    among: (names, many) => `You can read ${names}, not change ${many ? "them" : "it"}`,
    note: () => "Stays: you can't change it",
  },
  "agent at work": {
    alone: ({ who }) => `${who} is still working on it. Try again when it's done.`,
    among: (names, _, { who }) => `${who} is still working on ${names}`,
    note: ({ who }) => `Stays: ${who} is still working on it`,
  },
  "not saved yet": {
    alone: () => "What you typed in it isn't saved yet. Try again in a moment.",
    among: (names) => `What you typed in ${names} isn't saved yet`,
    note: () => "Stays: what you typed isn't saved yet",
  },
  "keeps changing": {
    alone: () => "It keeps changing right now. Try again in a moment.",
    among: (names, many) => `${names} ${many ? "keep" : "keeps"} changing right now`,
    note: () => "Keeps changing right now",
  },
  offline: {
    alone: () => "Can't reach Otterflo right now. Nothing was changed.",
    among: (names, many) => `${names} ${many ? "weren't" : "wasn't"} touched`,
    note: () => "Can't be reached",
  },
  lost: {
    alone: () => "The connection went away in the middle. Look at it again in a moment.",
    among: (names) => `Look at ${names} again in a moment`,
    note: () => "Can't be reached",
  },
  "name taken": {
    alone: ({ text }) => `Something else is called ${text} there now.`,
    among: (names) => `The old name of ${names} is taken`,
    note: () => "Stays: its old name is taken",
  },
  "folder gone": {
    alone: ({ text }) => text ?? "The folder it was in isn't there anymore.",
    among: (names, many) => `The folder ${names} ${many ? "were" : "was"} in isn't there anymore`,
    note: () => "Stays: its old folder is gone",
  },
  "not empty": {
    alone: () => "Other things are in it.",
    among: (names) => `Other things are in ${names}`,
    note: () => "Stays: other things are in it",
  },
  "no way back": {
    alone: ({ text }) => text ?? "It couldn't be brought back.",
    among: (names, many) => `${names} ${many ? "stay" : "stays"}, since ${many ? "they" : "it"} couldn't be brought back`,
    note: () => "Stays: it couldn't be brought back",
  },
  "changed by others": {
    alone: ({ who, justNow }) => `${who} changed it ${justNow ? "just now" : "since"}, so it stays.`,
    among: (names, many, { who }) => `${who} changed ${names}, so ${many ? "they stay" : "it stays"}`,
    note: ({ who }) => `Stays: ${who} changed it since`,
  },
  refused: {
    alone: ({ text = "Something went wrong. Try again." }) => asSentence(text),
    among: (names, _, { text = "Something went wrong." }) => `${names}: ${text}`,
    note: ({ text = "Something went wrong." }) => text,
  },
};
