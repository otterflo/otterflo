import type { Version } from "@/lib/storage/types";
import { atTime } from "@/lib/time";
import { calledAt, type Change } from "./change";
import { isLost, patiently, putItBack, refusalOf, who, type UndoDeps } from "./undo-run";
import { ChangedSince } from "./undo-storage";
import { REASONS, say, type Reason } from "./undo-words";

/*
 * A whole file as it was at one moment. All that was written since goes out of it, by everyone, so it
 * only happens on top of what the person was looking at. Nothing is lost: it stays in the file's
 * history, and one button puts it back.
 */

export interface GoBack {
  nodeId: string;
  /** Where the file is now. */
  path: string;
  version: number;
  /** When it was like that. */
  at: string;
  /** The newest version on the person's screen when they decided. */
  seen: number;
}

/** Repeats after someone else saved in between, or after the network went. */
const REPEATS = 3;

/** True when the file is like that now. It tells the person what happened. Never throws. */
export async function goBackTo({ nodeId, path, version, at, seen }: GoBack, deps: UndoDeps, now = new Date()): Promise<boolean> {
  const change: Change = { nodeId, path, kind: "changed", from: version, to: seen };
  const storage = deps.storageOf(change);
  const name = calledAt(path);
  const stays = (reason: Reason) => {
    deps.tell({ title: reason.why === "lost" ? say.notSure(change, name, true) : say.cantTakeBack(name), text: REASONS[reason.why].alone(reason), tone: "failed" });
    return false;
  };
  const done = (base: number, saved: Version) => {
    deps.tell({
      title: say.isAsItWas(name, atTime(at, now)),
      action: { label: say.putItBack, run: () => putItBack([{ nodeId, path, kind: "changed", from: base, to: saved.version }], deps) },
    });
    return true;
  };

  // The editor saves a moment after the last key.
  for (let waits = 0; deps.isUnsaved(nodeId); waits += 1) {
    if (waits === 5) return stays({ why: "not saved yet" });
    await deps.wait(500);
  }

  /** The version it was sent on top of, when no answer came. */
  let sentOn: number | null = null;
  for (let repeats = 0; ; repeats += 1) {
    try {
      const file = await patiently(() => storage.open(nodeId), deps);
      if (!file) return stays({ why: "not there" });
      const { node, versions } = file;
      const newest = versions.reduce((last, each) => (each.version > last.version ? each : last));
      const then = versions.find((each) => each.version === version);
      const next = sentOn === null ? undefined : versions.find((each) => each.version === sentOn! + 1);
      if (next && next.contentHash === then?.contentHash) return done(sentOn!, next);

      if (!deps.canWrite(node)) return stays({ why: "read only" });
      const agent = deps.agentAt(nodeId);
      if (agent) return stays({ why: "agent at work", who: agent });
      // What the person typed until just now they know about.
      const others = versions.filter((each) => each.version > seen && (each.createdBy.agent || each.createdBy.userId !== deps.me));
      if (others.length > 0) return stays({ why: "changed by others", who: who(others.map(({ createdBy }) => createdBy), deps.me), justNow: true });
      if (then && then.contentHash === newest.contentHash) {
        deps.tell({ title: say.wasLikeThat(name), tone: "nothing" });
        return true;
      }

      sentOn = newest.version;
      const { node: after, version: saved } = await deps.during("rewind", { id: nodeId, name }, () => storage.putBack(nodeId, version, newest.version));
      deps.show({ node: after, saved: { version: saved, text: null } });
      return done(newest.version, saved);
    } catch (error) {
      if (error instanceof ChangedSince) {
        // It wasn't written. Whoever was faster is found on the next look.
        sentOn = null;
        if (repeats === REPEATS) return stays({ why: "keeps changing" });
      } else if (!isLost(error)) return stays(refusalOf(error, change));
      else if (sentOn === null || repeats === REPEATS) return stays({ why: sentOn === null ? "offline" : "lost" });
      else await deps.wait(1000 * (repeats + 1));
    }
  }
}
