import { useEffect, useRef } from "react";
import type { MessageAboutKind, MessageAboutPart } from "@/lib/api/types";

/*
 * A message that was about a part of something ("the last line", "3 layers") says so above its words,
 * and a click there opens the thing and points at that part again. The page does the pointing: it says
 * how with `usePointAgain`. One that isn't on screen yet hears of it when it comes, if that is soon.
 */

type Parts = readonly MessageAboutPart[];

interface Listener {
  of: string;
  point: (parts: Parts) => void;
}

/** How long a click waits for its page: it loads, or the person went elsewhere. */
const WAITS_MS = 15_000;

const listeners = new Set<Listener>();
let waiting: { of: string; parts: Parts; until: number } | null = null;

const key = (kind: MessageAboutKind, id: string) => `${kind}:${id}`;

/** Points at `parts` of the thing again, now or when its page comes. */
export function pointAgain({ kind, id, parts }: { kind: MessageAboutKind; id: string; parts: Parts }, now = Date.now()): void {
  waiting = null;
  if (parts.length === 0) return;
  const of = key(kind, id);
  const there = [...listeners].filter((listener) => listener.of === of);
  if (there.length === 0) waiting = { of, parts, until: now + WAITS_MS };
  for (const listener of there) listener.point(parts);
}

/** What one page takes: what was clicked before it came, then every click while it is there. Answers with how to stop. */
export function onPointAgain(kind: MessageAboutKind, id: string, point: (parts: Parts) => void, now = Date.now()): () => void {
  const listener: Listener = { of: key(kind, id), point };
  listeners.add(listener);
  const held = waiting;
  if (held?.of === listener.of) {
    waiting = null;
    if (now < held.until) point(held.parts);
  }
  return () => listeners.delete(listener);
}

/**
 * For a page that can point at a part of its thing (the one it names with `usePageAbout`): `point` gets
 * the parts a message was about, by the ids the page gave them. Null while it still loads.
 */
export function usePointAgain(kind: MessageAboutKind, id: string | null, point: (parts: Parts) => void): void {
  const latest = useRef(point);
  useEffect(() => {
    latest.current = point;
  });
  useEffect(() => (id ? onPointAgain(kind, id, (parts) => latest.current(parts)) : undefined), [kind, id]);
}
