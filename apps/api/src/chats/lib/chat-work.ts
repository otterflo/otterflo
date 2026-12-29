// What a chat is about and what it changed, for one reader (contracts/product-api.md, "What chats
// are about"): the repo it worked in or the file its last run changed, whichever came last, else its
// focus. Only what the reader can open is named or counted: a file, a repo or a number from
// anywhere else is left out without a sign of it. Framework-free.
import { isHiddenPath } from '../../files-home/lib/changes.js';
import { isMyFilesPath } from '../../my-files/lib/my-files.js';
import type { RunFileChange } from '../../runs/lib/run-types.js';
import type { FileNow } from '../../search/lib/files-now.js';
import { lineTotal } from '../../sharing/lib/file-changes.js';
import { canOpenPath, type Reader } from '../../sharing/lib/hidden-parts.js';
import { mayBePlanPath } from '../../swarms/lib/plan-file.js';
import type { ChatFocus } from '../../tasks/lib/chat-focus.js';
import type { BranchWork, WorkPullRequest } from './branch-work.js';

export const ABOUT_KINDS = ['repo', 'file', 'project', 'team'] as const;
export type AboutKind = (typeof ABOUT_KINDS)[number];

export interface ChatAbout {
  kind: AboutKind;
  name: string;
  path: string;
  nodeId: string | null;
  /** The team folder it sits in; null for a file in the reader's Private. */
  teamId: string | null;
  /** A repo's mount and branch; null for the rest. */
  mountId: string | null;
  branch: string | null;
}

export interface ChatChanges {
  /** Null when no line was counted. */
  added: number | null;
  removed: number | null;
  files: number;
}

export interface ChatWork {
  chatId: string;
  about: ChatAbout;
  changes: ChatChanges | null;
  pullRequest: WorkPullRequest | null;
}

/** A finished run of a chat that changed files. */
export interface FileRun {
  startedBy: string;
  createdAt: Date;
  /** Its files as they were counted shortly after its end; null until then. */
  counted: { files: ReadonlyArray<Pick<RunFileChange, 'nodeId' | 'added' | 'removed'>>; missing: readonly string[] } | null;
  /** The paths it changed, read while they aren't counted. */
  changedFiles: readonly string[];
}

/** Who reads, and what they can open now. */
export interface WorkReader {
  userId: string;
  /** Signed in, not with a key: only then are their own Private files theirs to see. */
  signedIn: boolean;
  /** The team folders they can open. */
  folders: Reader;
  /** The team of a share root. */
  teamOfRoot: ReadonlyMap<string, string>;
  /** Where counted files are now, of those still there in a folder the reader can open. */
  files: ReadonlyMap<string, FileNow>;
}

interface ShownFile {
  path: string;
  nodeId: string | null;
  teamId: string | null;
  added: number | null;
  removed: number | null;
}

/**
 * The files of a run the reader may see, each once. A counted file is looked up by its node, so it
 * goes by its name now and drops out once it was deleted or moved out of their reach. Until they
 * are counted, and for Private files (never counted), the path the run gave says which it is.
 */
export function shownFiles(chatId: string, run: FileRun, reader: WorkReader): ShownFile[] {
  const shown: ShownFile[] = [];
  const mine = reader.signedIn && run.startedBy === reader.userId;
  for (const file of new Map(run.counted?.files.map((each) => [each.nodeId, each])).values()) {
    const now = reader.files.get(file.nodeId);
    if (now) shown.push({ path: now.path, nodeId: file.nodeId, teamId: reader.teamOfRoot.get(now.rootId) ?? null, added: file.added, removed: file.removed });
  }
  for (const path of new Set(run.counted ? run.counted.missing : run.changedFiles)) {
    const roots = reader.folders.rootsOfPath(path);
    if (roots.length) {
      // Counted without it: it was gone already, or the run never saved it.
      if (!run.counted && canOpenPath(path, reader.folders)) shown.push({ path, nodeId: null, teamId: reader.teamOfRoot.get(roots[0]!) ?? null, added: null, removed: null });
    } else if (mine && isMyFilesPath(path) && !isPlanOf(chatId, path)) {
      shown.push({ path, nodeId: null, teamId: null, added: null, removed: null });
    }
  }
  return shown.filter((file) => !isHiddenPath(file.path));
}

/** The plan a lead keeps for the chat itself (swarms/lib/plan-file.ts): how it works, not what it is about. */
const isPlanOf = (chatId: string, path: string) => mayBePlanPath(path) && path.toLowerCase().endsWith(` (${chatId.toLowerCase()}).md`);

const lines = (file: ShownFile) => (file.added ?? 0) + (file.removed ?? 0);

/** The chat as its row shows it, or null when there is nothing to say. `runs` come newest first. */
export function chatWork(chat: { id: string; focus: ChatFocus | null }, work: { branches: readonly BranchWork[]; runs: readonly FileRun[] }, reader: WorkReader): ChatWork | null {
  const branch = work.branches
    .filter((each) => !isHiddenPath(each.path))
    .reduce<BranchWork | null>((newest, each) => (!newest || each.workedAt > newest.workedAt ? each : newest), null);
  let run: FileRun | null = null;
  let files: ShownFile[] = [];
  for (const each of work.runs) {
    files = shownFiles(chat.id, each, reader);
    if (!files.length) continue;
    run = each;
    break;
  }
  // A run that worked in both counts for the repo: the branch was worked on since the run began.
  if (branch && (!run || branch.workedAt >= run.createdAt)) {
    return {
      chatId: chat.id,
      about: { kind: 'repo', name: branch.name, path: branch.path, nodeId: branch.nodeId, teamId: branch.teamId, mountId: branch.mountId, branch: branch.branch },
      changes: branch.counts?.files ? { added: branch.counts.added, removed: branch.counts.removed, files: branch.counts.files } : null,
      pullRequest: branch.pullRequest,
    };
  }
  if (run) {
    // The one it changed most; the first one when none stands out.
    const file = files.reduce((most, each) => (lines(each) > lines(most) ? each : most));
    return {
      chatId: chat.id,
      about: { kind: 'file', name: file.path.slice(file.path.lastIndexOf('/') + 1), path: file.path, nodeId: file.nodeId, teamId: file.teamId, mountId: null, branch: null },
      changes: { added: lineTotal(files.map((each) => each.added)), removed: lineTotal(files.map((each) => each.removed)), files: files.length },
      pullRequest: null,
    };
  }
  if (!chat.focus) return null;
  const { kind, id, name, path, teamId } = chat.focus;
  return { chatId: chat.id, about: { kind, name, path, nodeId: id, teamId, mountId: null, branch: null }, changes: null, pullRequest: null };
}
