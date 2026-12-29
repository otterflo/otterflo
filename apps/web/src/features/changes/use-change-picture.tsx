import { hashKey, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { SharedCut } from "./board-cut";
import type { ChangeEntry } from "./change-entries";
import { entryWords, type EntryWords } from "./entry-words";
import { Turns } from "./in-turns";
import type { Picture } from "./picture-of";
import type { ChangeReader, Drawn, ReadChange, ReadOptions } from "./read-change";
import { heightOf, isSameThing, toSeeOf, type Seen, type ToSee } from "./what-to-see";

/*
 * The small picture of a change, for whoever shows one: a list of changes, a chat, a page's history.
 * Nothing is read before it comes near the screen, no more than four things at a time, and what was
 * read once stays read, because a version never changes. What reads is loaded with the first one,
 * and what draws with the first one that is drawn.
 */

const AT_ONCE = 4;
/** One line for everything that reads a little about each of many changes. */
export const turns = new Turns(AT_ONCE);

/** This far outside what shows, in the page and in any list that scrolls. */
const NEAR = { rootMargin: "200px", scrollMargin: "200px" };

/** In how many places each picture is near the screen now, by its query. */
const wanted = new Map<string, number>();
export const isWanted = (hash: string) => wanted.has(hash);

/** Whether an element was ever near the screen. While it is, what its picture needs may be read (`isWanted`). */
export function useWanted(hash: string): [ref: (element: Element | null) => void, wasNear: boolean] {
  const [element, ref] = useState<Element | null>(null);
  const [near, setNear] = useState<"never" | "now" | "before">("never");
  useEffect(() => {
    if (!element) return;
    const left = (was: typeof near) => (was === "never" ? was : "before");
    const observer = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting ? "now" : left), NEAR);
    observer.observe(element);
    return () => {
      observer.disconnect();
      setNear(left);
    };
  }, [element]);

  const isNear = near === "now";
  useEffect(() => {
    if (!isNear) return;
    wanted.set(hash, (wanted.get(hash) ?? 0) + 1);
    turns.look();
    return () => {
      const others = wanted.get(hash)! - 1;
      if (others > 0) wanted.set(hash, others);
      else wanted.delete(hash);
    };
  }, [isNear, hash]);
  return [ref, near !== "never"];
}

type Drawings = typeof import("./change-drawings");

export interface LookRead extends ReadChange {
  /** What draws `drawn`. Null as well when it couldn't be fetched: the words are there without it. */
  drawings: Drawings | null;
}

/** Reads a line or a change, and fetches what draws it: were that left to the page, all of it would fail when it can't be fetched. */
export async function readLook(what: ToSee, readerOf: () => Promise<ChangeReader>, options: ReadOptions): Promise<LookRead> {
  const [{ readToSee }, reader] = await Promise.all([import("./read-change"), readerOf()]);
  const read = await readToSee(what, reader, options);
  return { ...read, drawings: read.drawn && (await import("./change-drawings").catch(() => null)) };
}

/** What was read of a line or a change. It is kept by all that the reading goes by. */
export function changeLookQuery(workspaceId: string, what: ToSee | null, { only }: ReadOptions, readerOf: () => Promise<ChangeReader>) {
  const queryKey = ["changes", workspaceId, only ?? "all", what] as const;
  const hash = hashKey(queryKey);
  return queryOptions({
    queryKey,
    queryFn: ({ signal }) => turns.run(() => readLook(what!, readerOf, { only }), { signal, isWanted: () => isWanted(hash) }),
    // What couldn't be drawn is asked for again, as soon as there is a connection or someone comes back to the page.
    staleTime: ({ state: { data } }) => (data?.drawn && !data.drawings ? 0 : Infinity),
    // Each file it reads is asked for again by itself.
    retry: false,
    // There are images in it.
    structuralSharing: false,
  });
}

/** What was read, for `ChangePicture`. Before that an empty box as high as the picture will be, where there surely is one. */
export function pictureOfRead(read: Pick<LookRead, "picture" | "drawn" | "drawings"> | undefined, what: ToSee | null): Picture | null {
  if (!read) {
    const height = what && heightOf(what);
    return height ? { kind: "pair", height } : null;
  }
  return read.drawn && read.drawings ? drawnPicture(read.drawn, read.drawings) : read.picture;
}

function drawnPicture(drawn: Drawn, { ImageHalf, BoardHalf }: Drawings): Picture {
  const { isNew, more } = drawn;
  const about = { kind: "pair", height: isNew ? 164 : 124, ...(isNew ? { labels: ["Before", "New"] as const } : {}), ...(more > 0 ? { more } : {}) } as const;
  if (drawn.kind === "images") return { ...about, before: drawn.before && <ImageHalf blob={drawn.before} />, after: <ImageHalf blob={drawn.after} /> };
  const { before, after, oids, css, images } = drawn;
  const cut = new SharedCut(before ? 2 : 1);
  const half = (side: "before" | "after", board: typeof after, corners: string) => (
    <BoardHalf side={side} board={board} cut={cut} oids={oids} css={css} images={images} corners={corners} />
  );
  return { ...about, before: before && half("before", before, "rounded-l-xl"), after: half("after", after, before ? "rounded-r-xl" : "rounded-xl") };
}

export interface ChangeLook {
  /** Goes on the element that shows the picture, or the line it stands in: it is read when that comes near the screen. */
  ref: (element: Element | null) => void;
  /** For `<ChangePicture {...picture} />`. Null while it isn't known, and when there is nothing small to see. */
  picture: Picture | null;
  /** The file's own title, when it has one: "Launch plan" for launch.md. */
  title: string | null;
  /** What changed in it, in a few words: "2 rows added". */
  changed: string | null;
  /** Not read yet. It is never an error: what can't be read has no picture. */
  isLoading: boolean;
}

function useLook(what: ToSee | null, options: ReadOptions): ChangeLook {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const queryClient = useQueryClient();
  const query = changeLookQuery(workspace.id, what, options, async () => {
    const { changeReader } = await import("./change-reader");
    return changeReader({ storage: session!.storage, tree: session!.tree, workspaceId: workspace.id, queryClient });
  });
  const hash = hashKey(query.queryKey);
  const [ref, wasNear] = useWanted(hash);
  const { data, isPending } = useQuery({
    ...query,
    enabled: session !== null && what !== null && wasNear,
    // A line that goes on keeps its picture until the new one is read.
    placeholderData: (before, from) => {
      const was = from?.queryKey[3];
      return was && what && isSameThing(was, what) ? before : undefined;
    },
  });
  // `what` by its hash: the same is often made anew. A picture made anew would be drawn anew.
  const picture = useMemo(() => pictureOfRead(data, what), [data, hash]);
  return { ref, picture, title: data?.title ?? null, changed: data?.changed ?? null, isLoading: what !== null && isPending };
}

/**
 * The picture of a change to one file, as a chat or a page's history has it, or of several that
 * belong together, the newest first. With `only: "words"` just its title and what changed.
 */
export function useChangePicture(seen: Seen | null, options: ReadOptions = {}): ChangeLook {
  return useLook(seen && { kind: "thing", seen }, options);
}

/** The picture of a line of `changeEntries`, and what the line is called and says, before it is read and after. */
export function useEntryPicture(entry: ChangeEntry, options: ReadOptions = {}): ChangeLook & { words: EntryWords } {
  const session = useWorkspaceStorage();
  const what = useMemo(() => session && toSeeOf(entry, session.tree.getState()), [entry, session]);
  const look = useLook(what, options);
  return { ...look, words: entryWords(entry, look) };
}
