/*
 * Following someone (contracts/live.md, "The web app"; W143b): choose a person, or an agent, and
 * the app opens what they open when the follower can, scrolls with them in a page, and frames the
 * window in their color with "Following Sam · Esc". It stops on the follower's own typing,
 * scrolling, navigating or Esc, and when the person leaves. Following someone into a file the
 * follower can't open says so and stays put.
 *
 * Agents aren't sessions: following one goes to the file it last changed, from agent presence,
 * and to its latest change there.
 */

export type FollowTarget =
  | { kind: "person"; userId: string; name: string; color: string }
  | { kind: "agent"; agentId: string; name: string; userId: string | null };

/** Where someone is: an activity and, when the viewer may see it, the file open in it. */
export interface FollowPlace {
  activity: string;
  node: string | null;
}

export type StopReason = "escape" | "typing" | "scrolling" | "navigation" | "gone" | "replaced";

export type FollowState =
  | { status: "idle"; stopped: StopReason | null }
  | {
      status: "following";
      target: FollowTarget;
      /** Where the follow last took the follower. */
      place: FollowPlace | null;
      /** Said when the follower can't go where the person is. */
      notice: string | null;
    };

export type FollowEvent =
  | { type: "follow"; target: FollowTarget }
  | { type: "stop"; reason: StopReason }
  /** The followed person (or agent) is here now. `openable` is false for a file the follower can't open. */
  | { type: "moved"; place: FollowPlace; openable: boolean }
  /** The follower went somewhere by themselves. */
  | { type: "navigated"; place: FollowPlace };

export type FollowEffect = { type: "open"; place: FollowPlace };

export const IDLE: FollowState = { status: "idle", stopped: null };

const samePlace = (a: FollowPlace | null, b: FollowPlace | null) => Boolean(a && b && a.activity === b.activity && a.node === b.node);

export function sameTarget(a: FollowTarget, b: FollowTarget): boolean {
  if (a.kind === "person" && b.kind === "person") return a.userId === b.userId;
  if (a.kind === "agent" && b.kind === "agent") return a.agentId === b.agentId && a.userId === b.userId;
  return false;
}

/** The follow's next state, and what the app should do. */
export function followReducer(state: FollowState, event: FollowEvent): { state: FollowState; effects: FollowEffect[] } {
  switch (event.type) {
    case "follow":
      if (state.status === "following" && sameTarget(state.target, event.target)) return { state, effects: [] };
      return { state: { status: "following", target: event.target, place: null, notice: null }, effects: [] };
    case "stop":
      if (state.status !== "following") return { state, effects: [] };
      return { state: { status: "idle", stopped: event.reason }, effects: [] };
    case "moved": {
      if (state.status !== "following") return { state, effects: [] };
      if (!event.openable) {
        // Stay put, and say so.
        const notice = `You can't follow ${firstName(state.target.name)} there`;
        return state.notice === notice ? { state, effects: [] } : { state: { ...state, notice }, effects: [] };
      }
      if (samePlace(state.place, event.place) && state.notice === null) return { state, effects: [] };
      return { state: { ...state, place: event.place, notice: null }, effects: samePlace(state.place, event.place) ? [] : [{ type: "open", place: event.place }] };
    }
    case "navigated":
      if (state.status !== "following" || state.place === null || samePlace(state.place, event.place)) return { state, effects: [] };
      return { state: { status: "idle", stopped: "navigation" }, effects: [] };
  }
}

/** Keys that are the follower's own typing: printable keys and editing keys, never a modifier or Esc alone. */
export function isTypingKey(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (event.key.length === 1) return true;
  return ["Enter", "Backspace", "Delete", "Tab"].includes(event.key);
}

/** Keys that scroll. */
export function isScrollKey(event: Pick<KeyboardEvent, "key">): boolean {
  return ["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "].includes(event.key);
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** "Following Sam" for the chip; the frame's label says the rest. */
export function followLabel(target: FollowTarget): string {
  return `Following ${firstName(target.name)}`;
}
