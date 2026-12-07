import { useEffect, useMemo, useRef, useState } from "react";
import { personColor } from "@/lib/live/colors";
import type { PresenceRoom } from "@/lib/live/presence-room";
import { useLiveSession, usePresence } from "./hooks";

/*
 * People on a design (W143c; contracts/live.md, "The web app", Designs): a presence room for the
 * design, with each person's pointer (in canvas pixels, the space artboards are placed in), the
 * artboard they're on and the layers they have selected. The canvas draws them in their colors;
 * agents keep their orange cursors. Editing a design together is later: designs still save as
 * operations rebased on newer versions.
 */

export interface DesignPersonMark {
  /** One per tab: the awareness client id. */
  key: string;
  userId: string;
  name: string;
  color: string;
  pointer: { x: number; y: number } | null;
  artboard: string | null;
  oids: readonly string[];
}

interface DesignState {
  pointer: { x: number; y: number } | null;
  selection: string[];
  artboard: string | null;
}

const POINTER_MS = 50;
/** Selected layers shared at most: an awareness entry stays well under the server's 16 KiB. */
const MAX_SELECTION = 200;

const isPoint = (value: unknown): value is { x: number; y: number } =>
  typeof value === "object" && value !== null && Number.isFinite((value as { x?: unknown }).x) && Number.isFinite((value as { y?: unknown }).y);

/** Others' marks on a design, from its presence room's awareness. Pure, for the hook and its tests. */
export function designMarks(states: ReadonlyMap<number, Record<string, unknown> | null>, ownClient: number): DesignPersonMark[] {
  const marks: DesignPersonMark[] = [];
  for (const [clientId, state] of states) {
    if (clientId === ownClient || !state) continue;
    const user = state.user as { userId?: unknown; name?: unknown; color?: unknown } | undefined;
    if (!user || typeof user.userId !== "string") continue;
    const design = (state.design ?? null) as { pointer?: unknown; selection?: unknown; artboard?: unknown } | null;
    marks.push({
      key: String(clientId),
      userId: user.userId,
      name: typeof user.name === "string" ? user.name : "",
      color: typeof user.color === "string" ? user.color : "#6B6B74",
      pointer: design && isPoint(design.pointer) ? { x: design.pointer.x, y: design.pointer.y } : null,
      artboard: design && typeof design.artboard === "string" ? design.artboard : null,
      oids: design && Array.isArray(design.selection) ? design.selection.filter((oid): oid is string => typeof oid === "string") : [],
    });
  }
  return marks;
}

export function useDesignPresence(nodeId: string, selection: { artboard: string | null; oids: readonly string[] }): {
  people: DesignPersonMark[];
  setPointer: (point: { x: number; y: number } | null, artboard: string | null) => void;
} {
  const session = useLiveSession();
  const presence = usePresence();
  const [room, setRoom] = useState<PresenceRoom | null>(null);
  const [people, setPeople] = useState<DesignPersonMark[]>([]);
  const local = useRef<DesignState>({ pointer: null, selection: [], artboard: null });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The room the pointer's timer publishes to: the one held now, never one let go of.
  const held = useRef<PresenceRoom | null>(null);

  useEffect(() => {
    if (!session) return;
    const { room: loading, release } = session.presenceRoom(nodeId);
    let next: PresenceRoom | null = null;
    let canceled = false;
    const update = () => {
      if (next) setPeople(designMarks(next.awareness.getStates() as Map<number, Record<string, unknown> | null>, next.awareness.clientID));
    };
    void loading.then((room) => {
      if (canceled) return;
      next = room;
      held.current = room;
      setRoom(room);
      room.awareness.on("change", update);
      update();
    });
    return () => {
      canceled = true;
      // A pointer update still waiting goes with the room: left set, the timer would stop every
      // pointer update after it.
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      held.current = null;
      if (next) {
        next.awareness.off("change", update);
        next.awareness.setLocalStateField("design", null);
      }
      release();
      setRoom(null);
      setPeople([]);
    };
  }, [session, nodeId]);

  // Who this tab is.
  const me = presence.people.find((person) => person.isMe) ?? null;
  const color = personColor(me?.color ?? 0);
  useEffect(() => {
    if (!room || !session) return;
    room.awareness.setLocalStateField("user", { userId: session.me.userId, name: session.me.name, color });
    room.awareness.setLocalStateField("session", presence.session);
  }, [room, session, color, presence.session]);

  // The selection goes out as it changes.
  const oids = selection.oids.join("\u0000");
  useEffect(() => {
    if (!room) return;
    local.current = { ...local.current, selection: selection.oids.slice(0, MAX_SELECTION), artboard: selection.artboard ?? local.current.artboard };
    room.awareness.setLocalStateField("design", local.current);
  }, [room, selection.artboard, oids]);

  const setPointer = useMemo(
    () => (point: { x: number; y: number } | null, artboard: string | null) => {
      local.current = { ...local.current, pointer: point ? { x: Math.round(point.x), y: Math.round(point.y) } : null, artboard: selection.artboard ?? artboard };
      if (!room || timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        held.current?.awareness.setLocalStateField("design", local.current);
      }, POINTER_MS);
    },
    [room, selection.artboard],
  );

  return { people, setPointer };
}
