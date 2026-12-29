// Which repos a message picks for a chat's run (contracts/github.md, "Chats", "Which repos").
// Framework-free.
import type { MountEntry } from './mount-entries.js';

/** What a message points at, as far as repos go. */
export interface RepoPick {
  /** The files and folders attached to it. */
  nodeIds: readonly string[];
  /** The mount of the repo the message is about: the repo itself, a pull request or a branch of it. Null when it is about none. */
  mountId: string | null;
}

/** Of these mounts, the ones the messages picked: a repo whose folder is attached, or that a message is about. */
export function pickedMounts(mounts: ReadonlyArray<Pick<MountEntry, 'id' | 'nodeId'>>, picks: readonly RepoPick[]): Set<string> {
  const nodes = new Set(picks.flatMap((pick) => pick.nodeIds));
  const about = new Set(picks.flatMap((pick) => pick.mountId ?? []));
  return new Set(mounts.filter((mount) => about.has(mount.id) || (!!mount.nodeId && nodes.has(mount.nodeId))).map((mount) => mount.id));
}
