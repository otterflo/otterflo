import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isNumber, readStored, writeStored } from "@/lib/local-storage";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { artboardNodes, type ArtboardFile } from "../model/design-files";
import { everyDesign } from "./brand-kits";

/*
 * "New" on a design and on its artboards: made since the person last looked at it, and not by them.
 * An agent working for them counts as somebody else. This device remembers what the newest thing in
 * each design was when it was left, so "New" stays while they look and is gone the next time. The
 * first time on a device nothing is new: nobody knows what they have seen.
 */

export interface Looks {
  /** When the newest thing there was had been made, the first time this device listed the designs. */
  since: number | null;
  /** The same for each design, when it was left. */
  left: Readonly<Record<string, number>>;
}

const NEVER: Looks = { since: null, left: {} };
/** Nothing is new forever, or a design nobody opens would always say so. */
const NEW_FOR_MS = 14 * 24 * 60 * 60_000;
/** The designs a device remembers. The ones left longest ago are forgotten first. */
const MOST_REMEMBERED = 400;

/** What was there when the design was last looked at. Null: nobody knows. */
export const lookedAt = (looks: Looks, designId: string): number | null => looks.left[designId] ?? looks.since;

const madeAt = (node: Pick<TreeNode, "createdAt"> | undefined): number => Date.parse(node?.createdAt ?? "") || 0;

/** Whether a file or a folder is new to `me`: made after `looked`, and not by them. */
export function isNewTo(me: string, node: Pick<TreeNode, "createdAt" | "updatedBy">, looked: number | null, now: number): boolean {
  const made = madeAt(node);
  if (looked === null || made === 0) return false;
  const isMine = node.updatedBy.userId === me && !node.updatedBy.agent;
  return !isMine && made > looked && now - made < NEW_FOR_MS;
}

/** When the newest of a design's artboards was made, or the design itself. */
export function newestMade(state: TreeState, designId: string): number {
  return Math.max(madeAt(getNode(state, designId)), ...artboardNodes(state, designId).map(madeAt));
}

/** Whether a design is new to `me`, or has an artboard that is. */
export function isNewDesign(state: TreeState, designId: string, looks: Looks, me: string, now: number): boolean {
  const looked = lookedAt(looks, designId);
  const design = getNode(state, designId);
  if (looked === null || !design) return false;
  return [design, ...artboardNodes(state, designId)].some((node) => isNewTo(me, node, looked, now));
}

const isLooks = (value: unknown): value is Looks => {
  if (typeof value !== "object" || value === null) return false;
  const { since, left } = value as Partial<Looks>;
  return (since === null || isNumber(since)) && typeof left === "object" && left !== null && Object.values(left).every(isNumber);
};

export interface LookStore {
  get(): Looks;
  subscribe(listener: () => void): () => void;
  /** The designs are listed here for the first time. Does nothing after that. */
  begin(newest: number): void;
  /** The design was left, with this the newest thing in it. */
  leave(designId: string, newest: number): void;
}

export function createLookStore(key: string): LookStore {
  let looks = readStored(key, NEVER, isLooks);
  const listeners = new Set<() => void>();
  const set = (next: Looks) => {
    looks = next;
    writeStored(key, next);
    for (const listener of listeners) listener();
  };
  return {
    get: () => looks,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    begin(newest) {
      if (looks.since === null) set({ ...looks, since: newest });
    },
    leave(designId, newest) {
      if (looks.left[designId] === newest) return;
      const { [designId]: _before, ...others } = looks.left;
      // An object's keys keep the order they were added in.
      set({ ...looks, left: Object.fromEntries([...Object.entries(others).slice(1 - MOST_REMEMBERED), [designId, newest]]) });
    },
  };
}

const stores = new Map<string, LookStore>();

function useLookStore(): { store: LookStore; me: string } {
  const { workspace, me } = useActiveWorkspace();
  const key = `otterflo.designs.seen.${workspace.id}.${me.user.id}`;
  let store = stores.get(key);
  if (!store) {
    store = createLookStore(key);
    stores.set(key, store);
  }
  return { store, me: me.user.id };
}

/** Which designs of a list are new to the person, by their ids. */
export function useNewDesigns(): ReadonlySet<string> {
  const { store, me } = useLookStore();
  const state = useTreeState();
  const looks = useSyncExternalStore(store.subscribe, store.get, store.get);
  useEffect(() => {
    if (state.loaded && looks.since === null) store.begin(Math.max(0, ...everyDesign(state).map(({ id }) => newestMade(state, id))));
  }, [state, looks, store]);
  return useMemo(() => {
    const now = Date.now();
    return new Set(everyDesign(state).flatMap(({ id }) => (isNewDesign(state, id, looks, me, now) ? [id] : [])));
  }, [state, looks, me]);
}

/** For whatever shows one of them, a CAD model, a circuit board and a brand kit too: leaving it is what counts as having seen it. */
export function useSeenWhenLeft(designId: string): void {
  const { store } = useLookStore();
  const state = useTreeState();
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    const leave = () => {
      const newest = newestMade(latest.current, designId);
      if (newest > 0) store.leave(designId, newest);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [store, designId]);
}

/** The artboards of the open design that are new to the person, by their own ids. They stay new for as long as it is open. */
export function useNewArtboards(designId: string, artboards: readonly ArtboardFile[]): ReadonlySet<string> {
  const { store, me } = useLookStore();
  const [looked] = useState(() => lookedAt(store.get(), designId));
  useSeenWhenLeft(designId);
  return useMemo(() => {
    const now = Date.now();
    return new Set(artboards.flatMap(({ id, node }) => (isNewTo(me, node, looked, now) ? [id] : [])));
  }, [artboards, looked, me]);
}
