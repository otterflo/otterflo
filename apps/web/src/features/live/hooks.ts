import { useSyncExternalStore } from "react";
import type { LiveStatus } from "@/lib/live/live-client";
import { peopleOnNode, type PersonPresence, type PresenceSnapshot } from "@/lib/live/presence";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { AgentPresence, AgentPresenceSnapshot } from "./agent-presence";
import { IDLE, type FollowState } from "./follow";
import { liveSessionFor, subscribeLiveSessions, type LiveSession } from "./session";

/*
 * The live view for screens: the active workspace's session, who's here, agents present and the
 * follow. Without a session (live off, unreachable, or not started yet) they read as empty, and
 * every screen works as it does without live.
 */

const noSubscribe = () => () => {};

export function useLiveSession(): LiveSession | null {
  const { workspace } = useActiveWorkspace();
  return useSyncExternalStore(subscribeLiveSessions, () => liveSessionFor(workspace.id));
}

const EMPTY_PRESENCE: PresenceSnapshot = { session: null, people: [], sessions: new Map() };
const EMPTY_AGENTS: AgentPresenceSnapshot = { all: [], byNode: new Map() };

export function useLiveStatus(): LiveStatus {
  const session = useLiveSession();
  return useSyncExternalStore(session?.subscribe ?? noSubscribe, () => session?.status ?? "idle");
}

export function usePresence(): PresenceSnapshot {
  const session = useLiveSession();
  return useSyncExternalStore(session?.presence.subscribe ?? noSubscribe, () => session?.presence.getSnapshot() ?? EMPTY_PRESENCE);
}

export function useAgentPresence(): AgentPresenceSnapshot {
  const session = useLiveSession();
  return useSyncExternalStore(session?.agents.subscribe ?? noSubscribe, () => session?.agents.getSnapshot() ?? EMPTY_AGENTS);
}

export function useFollow(): FollowState {
  const session = useLiveSession();
  return useSyncExternalStore(session?.subscribe ?? noSubscribe, () => session?.follow ?? IDLE);
}

/** People and agents on one file: people the server says have it open, agents that changed it in the last 30 s. */
export function useNodePresence(nodeId: string | null | undefined): { people: PersonPresence[]; agents: readonly AgentPresence[] } {
  const presence = usePresence();
  const agents = useAgentPresence();
  if (!nodeId) return { people: [], agents: [] };
  return { people: peopleOnNode(presence.people, nodeId), agents: agents.byNode.get(nodeId) ?? [] };
}
