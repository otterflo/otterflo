import { useCallback, useSyncExternalStore } from "react";

/*
 * What somebody has typed in the box at a picked thing, by design. It goes along to whatever they pick
 * next, and is there again when the design opens again. Kept in memory, for this page's life.
 */

export interface AskImage {
  file: File;
  /** For its small picture. */
  url: string;
  /** Its file in the design, once it is there: a second try doesn't add it twice. */
  nodeId?: string;
}

export interface AskDraft {
  words: string;
  images: readonly AskImage[];
  sending: boolean;
}

const NOTHING: AskDraft = { words: "", images: [], sending: false };
/** More would leave no room for the words. */
export const MAX_IMAGES = 3;

const drafts = new Map<string, AskDraft>();
const listeners = new Set<() => void>();

export const askDraft = (designId: string): AskDraft => drafts.get(designId) ?? NOTHING;

export function changeAskDraft(designId: string, change: Partial<AskDraft>): void {
  const before = askDraft(designId);
  const next = { ...before, ...change };
  for (const image of before.images) if (!next.images.some((each) => each.url === image.url)) URL.revokeObjectURL(image.url);
  if (!next.words && next.images.length === 0 && !next.sending) drafts.delete(designId);
  else drafts.set(designId, next);
  for (const listener of listeners) listener();
}

/** Adds as many as there is room for. */
export function addAskImages(designId: string, files: readonly File[]): void {
  const { images } = askDraft(designId);
  const added = files.slice(0, MAX_IMAGES - images.length).map((file) => ({ file, url: URL.createObjectURL(file) }));
  if (added.length > 0) changeAskDraft(designId, { images: [...images, ...added] });
}

/** Whether something is waiting there to be sent. */
export const hasAskDraft = (designId: string): boolean => askDraft(designId).words.trim() !== "" || askDraft(designId).images.length > 0;

/**
 * Sends it: its images go into the design first, then the question. What couldn't go stays, words and
 * images, with those already in the design not added again.
 */
export async function sendAskDraft(
  designId: string,
  { upload, ask }: { /** An image's node id; null when it couldn't be added, which it has said by then. */ upload: (file: File) => Promise<string | null>; ask: (text: string, attachments: string[]) => Promise<unknown> },
): Promise<void> {
  const { words, sending } = askDraft(designId);
  if (sending || !words.trim()) return;
  changeAskDraft(designId, { sending: true });
  try {
    for (const { url, file, nodeId } of askDraft(designId).images) {
      if (nodeId) continue;
      const id = await upload(file);
      if (!id) return changeAskDraft(designId, { sending: false });
      changeAskDraft(designId, { images: askDraft(designId).images.map((each) => (each.url === url ? { ...each, nodeId: id } : each)) });
    }
    await ask(
      words.trim(),
      askDraft(designId).images.flatMap(({ nodeId }) => nodeId ?? []),
    );
  } catch (error) {
    changeAskDraft(designId, { sending: false });
    throw error;
  }
  changeAskDraft(designId, NOTHING);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useAskDraft = (designId: string): AskDraft => useSyncExternalStore(subscribe, useCallback(() => askDraft(designId), [designId]));
