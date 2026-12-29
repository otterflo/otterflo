import { isApiError, networkError } from "@/lib/http/errors";
import type { StorageNode, Version } from "@/lib/storage/types";
import type { SyncTaskKind } from "@/shell/runtime/sync-activity";
import { calledAt, GUIDE, isArtboardPath, isDrawn, isMade, oneThingAt, type Change } from "./change";
import type { Author, FileNow, UndoPlan } from "./undo-plan";
import { ChangedSince, type OpenNode, type UndoStorage } from "./undo-storage";
import { asSentence, listed, PIECES, REASONS, say, type Part, type Reason, type WhyNot } from "./undo-words";

/*
 * How an undo is carried out: look at every file, plan (undo-plan.ts), ask once when something is
 * deleted or several files change, then write one file after another, each only on top of what was
 * read. Whatever happens in between, it looks again; what can't be done is said. No React here:
 * undo-change.ts gives it the app, the tests give it their own.
 */

/** What a question's list says about one file. */
export interface UndoFile {
  name: string;
  path: string;
  /** What happens to it when that isn't plain: "Gets deleted", "Stays: changed later". */
  note: string | null;
  stays: boolean;
}

export interface UndoQuestion {
  title: string;
  text: string | null;
  /** Empty for one file. */
  files: UndoFile[];
  /** The button that goes on. */
  action: string;
  deletes: boolean;
}

export interface UndoMessage {
  title: string;
  text?: string;
  /** "failed": something stays that should have gone. "nothing": there was nothing to do. */
  tone?: "failed" | "nothing";
  action?: { label: string; run: () => Promise<unknown> | void };
}

export interface UndoOptions {
  /** False when the caller has asked already. A file that would be deleted then stays when someone else changed it since. */
  ask?: boolean;
  /** Also while an agent still works on the file: for a line in the run that is doing it. */
  whileWorking?: boolean;
  /** How the page shows a change beside what came later. Else the file's History opens at the change. */
  seeBoth?: (change: Change) => void;
  /** Once all of it is undone (true, also when it was already), and each time it is put back or undone again from the message. */
  onSettled?: (isUndone: boolean) => void;
}

export interface UndoResult {
  /** Undone now. */
  undone: Change[];
  /** Was undone already. */
  gone: Change[];
  /** Stays as it is. `text` is a sentence to show. */
  left: Array<{ change: Change; why: WhyNot; text: string }>;
  /** What puts it back: the same function takes these. */
  back: Change[];
  /** The person said no. Nothing happened. */
  canceled: boolean;
}

/** What the app does for an undo: the hook (./undo-change.ts) fills it in, tests bring their own. */
export interface UndoDeps {
  storageOf(change: Change): UndoStorage;
  /** The signed-in person: "You". */
  me: string;
  canWrite(node: OpenNode): boolean;
  /** The agent that writes this file right now, by name. */
  agentAt(nodeId: string): string | null;
  /** Words typed here that aren't saved yet. */
  isUnsaved(nodeId: string): boolean;
  /** Known to be deleted, not only out of sight. */
  isDeleted(nodeId: string): boolean;
  /** Everything in a folder, however deep. */
  inside(folderId: string): ReadonlyArray<{ id: string; kind: "file" | "folder"; path: string }>;
  /** Shows at once what a write did. */
  show(done: { node: StorageNode; saved?: { version: Version; text: string | null } } | { removed: string }): void;
  /** Runs a write where the app says what it is saving. */
  during<T>(kind: SyncTaskKind, node: { id: string; name: string }, write: () => Promise<T>): Promise<T>;
  ask(question: UndoQuestion): Promise<boolean>;
  tell(message: UndoMessage): void;
  seeBoth(change: Change): void;
  wait(ms: number): Promise<void>;
}

// How it is done -----------------------------------------------------------------------------

/** Files bigger than this only go back as a whole: taking one change out of them would stop the page. */
const MOST_BYTES = { sheet: 10 * 1024 * 1024, text: 2 * 1024 * 1024 };
/** How often it reads more of a file's history to settle a doubt. */
const LOOKS = 4;
/** Repeats after someone else saved in between, or after the network went. */
const REPEATS = 3;
const AT_ONCE = 4;
/** A folder with more files than this never comes back (contracts/storage-api.yaml, `undelete`). */
const MOST_BACK = 2000;

interface Run {
  deps: UndoDeps;
  options: UndoOptions;
  /** This puts back what an undo took out. */
  isBack: boolean;
  /** Who the question named, by file: only their changes may go with it. Null before a question. */
  named: Map<string, readonly Author[]> | null;
  /** What this run deletes or moves away: a folder with only these in it can go too. */
  leaves: ReadonlySet<string>;
  /** The design or the skill that all of several files are in, by its name. */
  thing: string | null;
}

/** What puts back a folder that was deleted in one piece also knows what was in it. */
type Step = Change & { holds?: readonly Change[] };

/** A change, the file it is in, and what the plan is. */
interface Look {
  change: Step;
  node: OpenNode | null;
  /** The newest version when it was read. */
  base: number | null;
  versions: readonly Version[];
  plan: UndoPlan;
  piece?: Reason["piece"];
  /** A folder: what is deleted with it, as it is now. */
  holds?: readonly Change[];
}

type Outcome = { change: Change; name: string; /** A folder: what was made in it. */ holds?: readonly Change[] } & (
  | { kind: "done"; title: string; text?: string; back: Step[] }
  | { kind: "gone" }
  | { kind: "left"; reason: Reason; isRename: boolean }
);

/** What was found out before anything is written. `ends`: there is nothing to write. */
interface Ready {
  look: Look | null;
  ends: Outcome | null;
}

/** What is undone in one go: a file with its changes, the newest first, or a folder with what was made in it. */
interface Job {
  changes: Step[];
  ready: Ready;
  holds: Change[];
  /** How many of those are files. */
  files: number;
}

const keyOf = ({ nodeId, kind, from, to, before, after }: Change) => JSON.stringify([nodeId, kind, from, to, before, after]);
const nameOf = (change: Change, node: OpenNode | null) => (node?.id === GUIDE ? node.name : calledAt(node?.path ?? change.path));
const personKey = (author: Author) => [author.userId, author.agent?.id ?? "", author.runId ?? ""].join("|");

/** The people and agents who did something, by name: "You, Riley Moore and Otterflo". */
export function who(authors: readonly Author[], me: string): string {
  const names = authors.map((author) => (author.agent ? author.agent.name : author.userId === me ? "You" : author.name));
  return listed([...new Set(names)].sort((a, b) => Number(b === "You") - Number(a === "You")));
}

/** The request didn't arrive, or its answer didn't. */
export const isLost = (error: unknown) => isApiError(error) && (error.status === 0 || error.status >= 500);

/** A part of the app that is loaded when it is needed. Without a network it isn't there, like a file. */
export const loaded = <T>(part: Promise<T>): Promise<T> =>
  part.catch((cause: unknown) => {
    throw networkError("api", cause);
  });

/** Reads the file as it is now, and plans. */
async function lookAt(change: Change, { storageOf, isDeleted }: UndoDeps): Promise<Look> {
  // The plan takes pages, sheets and designs apart: a lot of code for a button nobody may press.
  const { textKindOf, undoPlan, wantedTexts } = await loaded(import("./undo-plan"));
  const storage = storageOf(change);
  const { node, versions } = (await storage.open(change.nodeId)) ?? { node: null, versions: [] };
  const texts = new Map<number, string>();
  const now: FileNow = {
    place: node && { parentId: node.parentId, name: node.name, path: node.path },
    deleted: !node && isDeleted(change.nodeId),
    versions,
    texts,
    bringsBack: !node && change.kind === "deleted" && (await storage.bringsBack()),
  };
  const kind = textKindOf(node?.path ?? change.path, node?.mediaType);
  const most = kind === "csv" || kind === "tsv" ? MOST_BYTES.sheet : MOST_BYTES.text;

  /** Reads these, and says whether all of them can be taken apart. */
  const read = async (wanted: readonly number[]): Promise<boolean> => {
    if (versions.some(({ version, size }) => wanted.includes(version) && size > most)) return false;
    const areTexts = await inTurn(wanted, async (version) => {
      try {
        const text = await storage.text(change.nodeId, version);
        if (text !== null) texts.set(version, text);
        return text !== null;
      } catch (error) {
        // One that can't be read is missing; the plan says what that means.
        if (isApiError(error, "not_found")) return true;
        throw error;
      }
    });
    return areTexts.every(Boolean);
  };

  if (!(await read(wantedTexts(change, now)))) now.isWhole = true;
  let plan = undoPlan(change, now);
  for (let looks = 0; looks < LOOKS && plan.kind === "overlap" && plan.look; looks += 1) {
    const had = texts.size;
    await read(plan.look);
    if (texts.size === had) break;
    plan = undoPlan(change, now);
  }
  const base = versions.reduce<number | null>((newest, { version }) => Math.max(newest ?? 0, version), null);
  return { change, node, base, versions, plan, piece: kind ? PIECES[kind] : undefined };
}

/** Reads once more, a few times, when the network went. */
export async function patiently<T>(read: () => Promise<T>, { wait }: UndoDeps): Promise<T> {
  for (let repeats = 1; ; repeats += 1) {
    try {
      return await read();
    } catch (error) {
      if (!isLost(error) || repeats > REPEATS) throw error;
      await wait(1000 * repeats);
    }
  }
}

const leftAt = (change: Change, node: OpenNode | null, reason: Reason): Outcome => ({
  kind: "left",
  change,
  name: nameOf(change, node),
  reason,
  isRename: change.kind === "moved" && change.before?.parentId === (node?.parentId ?? change.after?.parentId),
});

/** Why nothing is written, or null when something is. */
async function endsAt({ change, node, plan, piece }: Look, run: Run): Promise<Outcome | null> {
  const { deps, options } = run;
  if (plan.kind === "already gone") return { kind: "gone", change, name: nameOf(change, node) };
  const left = (reason: Reason) => leftAt(change, node, reason);
  if (!node && plan.kind === "can't") return left({ why: plan.why });
  if (node && !deps.canWrite(node)) return left({ why: "read only" });
  const agent = options.whileWorking ? null : deps.agentAt(change.nodeId);
  if (agent) return left({ why: "agent at work", who: agent });
  if (plan.kind === "can't") return left({ why: plan.why });
  if (plan.kind === "overlap") return left(change.kind === "moved" ? { why: "moved later" } : { why: "changed later", piece });
  if (plan.kind !== "delete") return null;

  if (node?.kind === "folder") {
    const inside = deps.inside(change.nodeId);
    const paths = inside.map(({ path }) => path);
    if (inside.some(({ id, path }) => !run.leaves.has(id) && !isDrawn(path, paths))) return left({ why: "not empty" });
    if (!(await deps.storageOf(change).bringsBack())) return left({ why: "no way back" });
  }
  const isAsked = run.named !== null;
  if (!isAsked && options.ask !== false) return null;
  const named = (run.named?.get(change.nodeId) ?? []).map(personKey);
  const others = plan.changedBy.filter((author) => !named.includes(personKey(author)));
  return others.length > 0 ? left({ why: "changed by others", who: who(others, deps.me), justNow: isAsked }) : null;
}

/** Looks at a change until it is clear what to do with it. Writes nothing. */
async function prepare(change: Change, run: Run): Promise<Ready> {
  const { deps } = run;
  // The editor saves a moment after the last key.
  for (let waits = 0; deps.isUnsaved(change.nodeId); waits += 1) {
    if (waits === 5) return { look: null, ends: leftAt(change, null, { why: "not saved yet" }) };
    await deps.wait(500);
  }
  const read = () => patiently(() => lookAt(change, deps), deps);
  try {
    let look = await read();
    // What can't be read may have been deleted in this moment. A second look knows.
    if (look.plan.kind === "can't" && look.plan.why === "unreadable") look = await read();
    return { look, ends: await endsAt(look, run) };
  } catch (error) {
    return { look: null, ends: leftAt(change, null, isLost(error) ? { why: "offline" } : refusalOf(error, change)) };
  }
}

/** Writes what the plan says, on top of what was read. */
async function carryOut(look: Look, run: Run): Promise<Outcome> {
  const { change, node, base, plan } = look;
  const { deps } = run;
  const storage = deps.storageOf(change);
  const id = change.nodeId;
  const during = <T>(kind: SyncTaskKind, write: () => Promise<T>) => deps.during(kind, { id, name: nameOf(change, node) }, write);
  switch (plan.kind) {
    case "put back": {
      const { node: after, version } = await during("rewind", () => storage.putBack(id, plan.version, base!));
      deps.show({ node: after, saved: { version, text: null } });
      return doneBy(look, run, after, version.version);
    }
    case "merge": {
      const { node: after, version } = await during("save", () => storage.save(id, plan.text, base!, node!.mediaType ?? null));
      deps.show({ node: after, saved: { version, text: plan.text } });
      return doneBy(look, run, after, version.version);
    }
    case "delete":
      await during("delete", () => storage.remove(id, base));
      deps.show({ removed: id });
      return doneBy(look, run, null, null);
    case "bring back": {
      const after = await during("create", () => storage.bringBack(id));
      deps.show({ node: after });
      return doneBy(look, run, after, after.version ?? null);
    }
    case "move back": {
      const after = await during("move", () => storage.place(node!, plan.to));
      deps.show({ node: after });
      return doneBy(look, run, after, null);
    }
    default:
      throw new Error(`Nothing to write for "${plan.kind}".`);
  }
}

/** What was done, in words, and what puts it back. `after` is the file now, `to` its new version. */
async function doneBy({ change, node, base, plan, holds }: Look, { deps, isBack }: Run, after: OpenNode | null, to: number | null): Promise<Outcome> {
  const { nodeId } = change;
  const name = nameOf(change, after ?? node);
  const path = after?.path ?? node?.path ?? change.path;
  const done = (title: string, text: string | null, back: Step[]): Outcome => ({ kind: "done", change, name, title, ...(text ? { text } : {}), back });
  switch (plan.kind) {
    case "delete": {
      const comesBack = await deps.storageOf(change).bringsBack();
      return done(say.deleted(name), null, comesBack ? [{ nodeId, path, kind: "deleted", from: base, to: null, ...(holds ? { holds } : {}) }] : []);
    }
    case "bring back": {
      const was = calledAt(change.path);
      const again: Change = { nodeId, path, kind: "made", from: to, to };
      // A folder can only be deleted again when it is known what was in it: people may have put more there by now.
      const back = to !== null ? [again] : change.holds ? [again, ...change.holds] : [];
      return done(say.isBack(was), was === name ? null : say.newName(name), back);
    }
    case "move back": {
      const folder = path.split("/").filter(Boolean).slice(-2, -1)[0];
      const moves = plan.to.parentId !== node?.parentId;
      return done(
        folder && moves ? say.isBackIn(name, folder) : say.isCalled(name),
        null,
        node?.parentId ? [{ nodeId, path, kind: "moved", from: null, to: null, before: { parentId: node.parentId, name: node.name }, after: plan.to }] : [],
      );
    }
    default: {
      const status = plan.kind === "put back" || plan.kind === "merge" ? plan.status : undefined;
      const text = [status?.to ? say.status(status.to) : null, plan.kind === "merge" ? say.laterStays : null].filter(Boolean).join(" ");
      return done((isBack ? say.putBack : say.undid)(name), text, base !== null && to !== null ? [{ nodeId, path, kind: "changed", from: base, to }] : []);
    }
  }
}

/** Why the service said no. */
export function refusalOf(error: unknown, change: Change, plan?: UndoPlan): Reason {
  if (!isApiError(error)) {
    // Our own mistake: its words help nobody here, but they do in a report.
    console.error(error);
    return { why: "refused" };
  }
  switch (error.code) {
    case "name_taken":
      return { why: "name taken", text: plan?.kind === "move back" ? plan.to.name : calledAt(change.path) };
    case "parent_gone":
      return { why: "folder gone", text: say.bringFolderFirst };
    case "not_found":
      if (plan?.kind === "bring back") return { why: "not yours to bring back" };
      if (plan?.kind === "move back") return { why: "folder gone" };
      return { why: "unreadable" };
    case "forbidden":
      // The Guide says itself who may change it.
      if (change.nodeId === GUIDE) break;
      return { why: plan?.kind === "bring back" ? "not yours to bring back" : "read only" };
    case "too_large":
      if (plan?.kind === "bring back") return { why: "refused", text: say.tooMany };
  }
  return { why: "refused", text: error.message };
}

/** Undoes one change: writes, and looks `again` when someone was faster or the network went. */
async function undoOne(change: Change, run: Run, first?: Ready, again = () => prepare(change, run)): Promise<Outcome> {
  const { deps } = run;
  let ready = first ?? (await again());
  /** A write whose answer never came. */
  let sent: Look | null = null;
  const tries = { stale: 0, lost: 0, missing: 0 };
  for (;;) {
    const { look, ends } = ready;
    if (sent && look) {
      const has = await hasArrived(sent, look, deps);
      if (has === null) return leftAt(change, look.node, { why: "lost" });
      if (has) {
        if (sent.plan.kind === "delete") deps.show({ removed: change.nodeId });
        return doneBy(sent, run, look.node, sent.plan.kind === "bring back" ? look.base : sent.base! + 1);
      }
    }
    if (ends) return sent && ends.kind === "left" && ends.reason.why === "offline" ? { ...ends, reason: { why: "lost" } } : ends;
    try {
      return await carryOut(look!, run);
    } catch (error) {
      if (error instanceof ChangedSince) {
        if (++tries.stale > REPEATS) return leftAt(change, look!.node, { why: "keeps changing" });
      } else if (isLost(error)) {
        sent = look;
        if (++tries.lost > REPEATS) return leftAt(change, look!.node, { why: "lost" });
        await deps.wait(1000 * tries.lost);
      } else if (!isApiError(error, "not_found") || ++tries.missing > 1) {
        return leftAt(change, look!.node, refusalOf(error, change, look!.plan));
      }
      // Not found, once: it may have gone in this moment, or have come back by someone else's hand.
    }
    ready = await again();
  }
}

/** Whether a write whose answer never came did what it was for. Null when that can't be found out. */
async function hasArrived({ change, base, plan }: Look, now: Look, deps: UndoDeps): Promise<boolean | null> {
  switch (plan.kind) {
    case "delete":
      return !now.node;
    case "put back":
    case "merge": {
      // It was for the version right after `base`, and what stands there is it, or someone was faster.
      const next = now.versions.find(({ version }) => version === base! + 1);
      if (!next) return false;
      if (plan.kind === "put back") return next.contentHash === now.versions.find(({ version }) => version === plan.version)?.contentHash;
      const text = await patiently(() => deps.storageOf(change).text(change.nodeId, next.version), deps).catch(() => undefined);
      return text === undefined ? null : text === plan.text;
    }
    default:
      return now.plan.kind === "already gone";
  }
}

/** Runs `work` for each, a few at a time, and keeps the order. */
async function inTurn<T, R>(list: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const index = next++;
      results[index] = await work(list[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, list.length) }, worker));
  return results;
}

/**
 * The changes by file, in the order they can be undone: what was deleted comes back first, a folder
 * before what was in it; what was made goes last, a folder after what is in it.
 */
function byFile(changes: readonly Step[]): Step[][] {
  const paths = changes.map(({ path }) => path);
  const files = new Map<string, Step[]>();
  for (const change of changes) {
    if (isDrawn(change.path, paths)) continue;
    const file = files.get(change.nodeId) ?? [];
    if (!file.some((each) => keyOf(each) === keyOf(change))) file.push(change);
    files.set(change.nodeId, file);
  }
  const turn = ([change]: Change[]) => (change!.kind === "deleted" ? 0 : isMade(change!) ? 2 : 1);
  const depth = ([change]: Change[]) => change!.path.split("/").length;
  return [...files.values()]
    // A file that was made here goes with all that was done to it since.
    .map((file) => (file.some(isMade) ? file.filter(isMade).slice(0, 1) : file))
    .sort((a, b) => turn(a) - turn(b) || (turn(a) - 1) * (depth(b) - depth(a)));
}

const plansDelete = ({ look, ends }: Ready) => (!ends && look?.plan.kind === "delete" ? { look, changedBy: look.plan.changedBy } : null);

/**
 * A folder that was made here takes along what was made in it: one question, one delete, one way
 * back. When one thing in it has to stay, all of it does.
 */
function inOnePiece(jobs: Job[], { inside }: UndoDeps): Job[] {
  const held = new Set<Job>();
  // The outermost first: the list has them after what is in them.
  for (const job of [...jobs].reverse()) {
    const look = plansDelete(job.ready)?.look;
    if (held.has(job) || look?.node?.kind !== "folder") continue;
    const all = inside(look.change.nodeId);
    const ids = new Set(all.map(({ id }) => id));
    const inner = jobs.filter(({ changes: [change] }) => ids.has(change!.nodeId) && isMade(change!));
    const stays = inner.map(({ ready }) => ready.ends).find((ends) => ends?.kind === "left");
    const isTooMuch = all.filter(({ kind }) => kind === "file").length > MOST_BACK;
    const reason: Reason | null = isTooMuch ? { why: "no way back", text: say.tooManyToDelete } : stays?.kind === "left" ? stays.reason : null;
    if (reason) job.ready = { look, ends: leftAt(look.change, look.node, reason) };
    for (const each of inner) held.add(each);
    job.holds = inner.map(({ changes: [change] }) => change!);
    job.files = inner.filter(({ ready }) => ready.look?.node?.kind === "file").length;
  }
  return jobs.filter((job) => !held.has(job));
}

/** Looks at a folder and all that goes with it, right before it does. */
async function lookTogether({ changes: [change], holds }: Job, run: Run): Promise<Ready> {
  const ready = await prepare(change!, run);
  if (!plansDelete(ready)) return ready;
  const inner = await inTurn(holds, (each) => prepare(each, run));
  const stays = inner.map(({ ends }) => ends).find((ends) => ends?.kind === "left");
  if (stays?.kind === "left") return { look: ready.look, ends: leftAt(change!, ready.look!.node, stays.reason) };
  const asNow = inner.flatMap(({ look }): Change[] => (look?.node ? [{ nodeId: look.node.id, path: look.node.path, kind: "made", from: look.base, to: look.base }] : []));
  return { look: { ...ready.look!, holds: asNow }, ends: null };
}

/** Undoes that are under way, so that a second click doesn't do it twice. */
const running = new WeakMap<UndoStorage, Map<string, Promise<UndoResult>>>();

const start = (deps: UndoDeps, options: UndoOptions, isBack: boolean): Run => ({ deps, options, isBack, named: null, leaves: new Set(), thing: null });
export const NOTHING: UndoResult = { undone: [], gone: [], left: [], back: [], canceled: false };

/** Undoes changes, says what happened, and offers to put it back. A list has the newest first. Never throws. */
export function undoChanges(changes: readonly Change[], deps: UndoDeps, options: UndoOptions = {}): Promise<UndoResult> {
  return once(changes, start(deps, options, false));
}

/** Takes out what came in the place of something, and says that is back: "Put it back in pricing.md". */
export function putItBack(changes: readonly Change[], deps: UndoDeps): Promise<UndoResult> {
  return once(changes, start(deps, { ask: false }, true));
}

function once(changes: readonly Step[], run: Run): Promise<UndoResult> {
  const [first] = changes;
  if (!first) return Promise.resolve(NOTHING);
  const storage = run.deps.storageOf(first);
  const under = running.get(storage) ?? new Map<string, Promise<UndoResult>>();
  running.set(storage, under);
  const key = changes.map(keyOf).join();
  const same = under.get(key);
  // A second place that shows the change hears of it too.
  if (same) return same.then((result) => (settle(result, run), result));
  const result = undoAll(changes, run).catch((error: unknown) => wentWrong(changes, error, run)).finally(() => under.delete(key));
  under.set(key, result);
  return result;
}

/** What nobody thought of. It claims nothing about the files: what was written is in their history. */
function wentWrong(changes: readonly Change[], error: unknown, { deps, isBack }: Run): UndoResult {
  const reason = refusalOf(error, changes[0]!);
  const text = REASONS[reason.why].alone(reason);
  deps.tell({ title: say.cant(isBack), text, tone: "failed" });
  return { ...NOTHING, left: changes.map((change) => ({ change, why: reason.why, text })) };
}

async function undoAll(changes: readonly Step[], run: Run): Promise<UndoResult> {
  const { deps, options } = run;
  const files = byFile(changes);
  run.leaves = new Set(files.flatMap(([change]) => (isMade(change!) || change!.kind === "moved" ? [change!.nodeId] : [])));

  // Look at every file before asking, and before writing anything.
  const looks = await inTurn(files, ([change]) => prepare(change!, run));
  const jobs = inOnePiece(files.map((file, index) => ({ changes: file, ready: looks[index]!, holds: [], files: 0 })), deps);
  const named = new Map(looks.flatMap((ready) => {
    const deletes = plansDelete(ready);
    return deletes ? [[deletes.look.change.nodeId, deletes.changedBy] as const] : [];
  }));
  if (jobs.length > 1) run.thing = oneThingAt(jobs.map(pathOf));
  let isOffline = looks.some(({ ends }) => isCutOff(ends));
  const isOpen = jobs.some(({ ready }) => !ready.ends);
  if (!isOffline && isOpen && options.ask !== false && (jobs.length > 1 || plansDelete(jobs[0]!.ready))) {
    run.named = named;
    const isYes = await deps.ask(await questionFor(jobs, run)).catch((error: unknown) => {
      // The question itself couldn't be loaded.
      if (!isLost(error)) throw error;
      isOffline = true;
      return true;
    });
    if (!isYes) return { ...NOTHING, canceled: true };
  }

  // From here on a folder goes only with what the question said was in it.
  run.leaves = new Set(jobs.flatMap(({ holds }) => holds.map(({ nodeId }) => nodeId)));
  const outcomes: Outcome[][] = [];
  for (const job of jobs) {
    const done: Outcome[] = [];
    for (const change of job.changes) {
      const ready = change === job.changes[0] ? job.ready : undefined;
      let outcome: Outcome;
      if (isOffline) outcome = ready?.ends?.kind === "gone" ? ready.ends : leftAt(change, ready?.look?.node ?? null, { why: "offline" });
      else if (ready && !ready.ends && ready.look?.node?.kind === "folder" && ready.look.plan.kind === "delete") outcome = await undoOne(change, run, undefined, () => lookTogether(job, run));
      else outcome = await undoOne(change, run, ready);
      done.push(job.holds.length > 0 ? { ...outcome, holds: job.holds } : outcome);
      isOffline ||= isCutOff(outcome);
      // What was done to the file before this one stands on it.
      if (outcome.kind === "left") break;
    }
    outcomes.push(done);
  }
  return finish(outcomes, run);
}

const isCutOff = (outcome: Outcome | null) => outcome?.kind === "left" && (outcome.reason.why === "offline" || outcome.reason.why === "lost");

/** Where it is now, or was when the change was made. */
const pathOf = ({ changes: [change], ready }: Job) => ready.look?.node?.path ?? change!.path;
/** What of a design or a skill gets deleted, in a word. */
function partIn(jobs: readonly Job[]): Part {
  const folders = jobs.filter(({ ready }) => ready.look?.node?.kind === "folder").length;
  if (folders > 0) return folders === jobs.length ? "folder" : "thing";
  return jobs.every((job) => isArtboardPath(pathOf(job))) ? "artboard" : "file";
}
/** An artboard's name without its design's, where that is named already. */
const nameIn = (thing: string | null, name: string) => (thing && name.endsWith(` of ${thing}`) ? name.slice(0, -` of ${thing}`.length) : name);

/** Everyone the question has to name: who changed the file since, or something in the folder. */
function changedIn({ ready, holds }: Job, { deps, named }: Run): string | null {
  const authors = [...(plansDelete(ready)?.changedBy ?? []), ...holds.flatMap(({ nodeId }) => named?.get(nodeId) ?? [])];
  return authors.length > 0 ? who(authors, deps.me) : null;
}

/** What the question's list says about a file. */
function noteOf(job: Job, run: Run): Pick<UndoFile, "note" | "stays"> {
  const { look, ends } = job.ready;
  if (ends?.kind === "left") return { note: REASONS[ends.reason.why].note(ends.reason), stays: true };
  if (ends) return { note: say.alreadyUndone, stays: true };
  const goes = (note: string | null) => ({ note, stays: false });
  const plan = look?.plan;
  switch (plan?.kind) {
    case "delete": {
      const others = changedIn(job, run);
      return goes([say.willDelete(filesIn(job)), ...(others ? [say.changedSince(others)] : [])].join(". "));
    }
    case "bring back":
      return goes(say.willComeBack);
    case "move back":
      return goes(plan.to.parentId === look?.node?.parentId ? say.willRename : say.willMove);
    case "put back":
    case "merge":
      return goes(plan.status?.to ? say.willBeStatus(plan.status.to) : null);
    default:
      return goes(null);
  }
}

/** How many files go with a folder. None for a design or a skill: people see those as one thing. */
const filesIn = ({ holds, files }: Job) => (holds.some(({ path }) => /\/(?:design\.json|skill\.md)$/i.test(path)) ? 0 : files);

async function questionFor(jobs: readonly Job[], run: Run): Promise<UndoQuestion> {
  const { deps, isBack } = run;
  const deletes = jobs.flatMap(({ ready }) => plansDelete(ready) ?? []);
  const comesBack = deletes[0] ? await deps.storageOf(deletes[0].look.change).bringsBack() : true;
  const [only] = jobs;
  if (jobs.length === 1) {
    const others = changedIn(only!, run);
    const files = filesIn(only!);
    const text = [others ? asSentence(say.changedSince(others)) : null, files > 0 ? say.goWithIt(files) : null, comesBack ? say.canComeBack : say.cantComeBack];
    const { look } = deletes[0]!;
    return { title: say.askDelete(nameOf(look.change, look.node)), text: text.filter(Boolean).join(" "), files: [], action: say.delete, deletes: true };
  }
  const { thing } = run;
  const part = thing ? partIn(jobs.filter(({ ready }) => plansDelete(ready))) : null;
  return {
    title: say.askMany(thing ?? say.files(jobs.length), isBack),
    text: deletes.length > 0 ? say.someDeleted(deletes.length, jobs.length, comesBack, part) : null,
    files: jobs.map((job) => ({ name: nameIn(thing, nameOf(job.changes[0]!, job.ready.look?.node ?? null)), path: pathOf(job), ...noteOf(job, run) })),
    action: isBack ? say.putItBack : say.undo,
    deletes: deletes.length > 0,
  };
}

/** Tells a caller that its change is out, or back. */
function settle({ undone, left, canceled }: UndoResult, { options, isBack }: Run): void {
  if (!canceled && (isBack ? undone.length > 0 : left.length === 0)) options.onSettled?.(!isBack);
}

/** Tells the person, and gives the caller the same. */
function finish(outcomes: Outcome[][], run: Run): UndoResult {
  const { deps, options, isBack } = run;
  const all = outcomes.flat();
  const done = all.filter((outcome) => outcome.kind === "done");
  const left = all.filter((outcome) => outcome.kind === "left");
  const changesOf = ({ change, holds = [] }: Outcome) => [change, ...holds];
  const result: UndoResult = {
    undone: done.flatMap(changesOf),
    gone: all.filter(({ kind }) => kind === "gone").flatMap(changesOf),
    left: left.flatMap((outcome) => changesOf(outcome).map((change) => ({ change, why: outcome.reason.why, text: REASONS[outcome.reason.why].alone(outcome.reason) }))),
    back: done.flatMap(({ back }) => back).reverse(),
    canceled: false,
  };
  settle(result, run);

  const message = outcomes.length > 1 ? tellMany(outcomes, run) : tellOne(outcomes[0]!, isBack);
  const only = all.length === 1 ? result.back[0]?.kind : undefined;
  const again = only === "made" ? say.deleteAgain : isBack && only !== "deleted" ? say.undoAgain : say.putItBack;
  const [first] = left;
  // The Guide is no file to open.
  const seeBoth = options.seeBoth ?? (first?.change.nodeId === GUIDE ? undefined : deps.seeBoth);
  const isBeside = all.length === 1 && first && (first.reason.why === "changed later" || first.reason.why === "whole file");
  deps.tell({
    ...message,
    ...(result.back.length > 0
      ? {
          action: {
            label: again,
            run: () => once(result.back, start(deps, { ...options, ask: false }, !isBack)),
          },
        }
      : isBeside && seeBoth
        ? { action: { label: say.seeBoth, run: () => seeBoth(first.change) } }
        : {}),
  });
  return result;
}

function tellOne(outcomes: Outcome[], isBack: boolean): UndoMessage {
  const [last] = outcomes.slice(-1);
  const done = outcomes.filter((outcome) => outcome.kind === "done");
  if (last!.kind === "left") {
    const { change, name, reason, isRename } = last!;
    const text = REASONS[reason.why].alone(reason);
    if (done.length > 0) return { title: (isBack ? say.putBackPart : say.undidPart)(name), text };
    return { title: reason.why === "lost" ? say.notSure(change, name, isBack) : say.cantDo(change, name, isBack, isRename), text, tone: "failed" };
  }
  if (done.length === 0) return { title: isBack ? say.isThere : say.isGone, tone: "nothing" };
  if (outcomes.length === 1) return { title: done[0]!.title, ...(done[0]!.text ? { text: done[0]!.text } : {}) };
  return { title: (isBack ? say.putBack : say.undid)(last!.name) };
}

function tellMany(files: Outcome[][], { isBack, thing }: Run): UndoMessage {
  const lefts = files.flatMap((file) => file.filter((outcome) => outcome.kind === "left"));
  const gone = files.filter((file) => file.every((outcome) => outcome.kind === "gone"));
  const done = files.length - lefts.length - gone.length;
  if (gone.length === files.length) return { title: isBack ? say.isThere : say.isGone, tone: "nothing" };

  // One sentence for each reason, with the files it holds for.
  const byReason = new Map<string, Array<(typeof lefts)[number]>>();
  for (const outcome of lefts) {
    const key = [outcome.reason.why, outcome.reason.who, outcome.reason.why === "refused" ? outcome.reason.text : ""].join("|");
    byReason.set(key, [...(byReason.get(key) ?? []), outcome]);
  }
  const wentOffline = lefts.some(({ reason }) => reason.why === "offline" || reason.why === "lost");
  const text = [
    ...(wentOffline ? [say.wentOffline(done > 0)] : []),
    ...[...byReason.values()].map((group) => {
      const { reason } = group[0]!;
      return asSentence(REASONS[reason.why].among(listed(group.map(({ name }) => nameIn(thing, name))), group.length > 1, reason));
    }),
    ...(gone.length > 0 ? [say.doneAlready(gone.map((file) => nameIn(thing, file[0]!.name)), isBack)] : []),
  ].join(" ");
  if (done === 0) return { title: say.cant(isBack), text, tone: "failed" };
  const inOneThing = lefts.length === 0 ? (isBack ? say.putBack : say.undid) : isBack ? say.putBackPart : say.undidPart;
  return { title: thing ? inOneThing(thing) : say.many(isBack, done, files.length), ...(text ? { text } : {}) };
}
