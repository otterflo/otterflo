import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AGENT_COLOR, personColor, withAlpha } from "@/lib/live/colors";
import type { PersonPresence } from "@/lib/live/presence";
import { pageInk } from "@/lib/page-ink";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { displayName } from "@/features/files/display-name";
import type { AgentPresence } from "./agent-presence";
import { Face } from "./faces";
import { firstName, sameTarget, type FollowTarget } from "./follow";
import { useAgentPresence, useFollow, useLiveSession, usePresence } from "./hooks";
import type { RoomPerson } from "./page-room";
import { agentLabel, agentSubject, personSubject, whereLabel } from "./presence-model";

/*
 * Who's here (W143b): the people and agents in this doc, then everyone elsewhere in the workspace,
 * with where they are and a Follow button. Agents writing show the halftone sea in blue words.
 */

export interface WhosHereProps {
  /** The doc this panel opened from, or null for the whole workspace (the status bar). */
  nodeId?: string | null;
  /** People in the doc's page room, for "Editing Timeline". */
  roomPeople?: readonly RoomPerson[];
  sectionOf?: (head: unknown) => string | null;
}

export function WhosHere({ nodeId = null, roomPeople, sectionOf }: WhosHereProps) {
  const presence = usePresence();
  const agents = useAgentPresence();
  const tree = useTreeState();
  const activity = useAgentActivity();
  const titleOf = (node: string) => {
    const found = getNode(tree, node);
    return found ? displayName(found, tree) : null;
  };

  const here = nodeId ? presence.people.filter((person) => person.nodes.includes(nodeId)) : [];
  const me = presence.people.find((person) => person.isMe) ?? null;
  const agentsHere = nodeId ? (agents.byNode.get(nodeId) ?? []) : [];
  const elsewhere = presence.people.filter((person) => !person.isMe && !here.includes(person));
  const agentsElsewhere = agents.all.filter((agent) => agent.nodeId !== nodeId);

  const inDoc = nodeId ? [...agentsHere.map((agent) => ({ agent })), ...here.filter((person) => !person.isMe).map((person) => ({ person })), ...(me ? [{ person: me }] : [])] : [];
  const others = [...agentsElsewhere.map((agent) => ({ agent })), ...elsewhere.map((person) => ({ person }))];

  const lineFor = (person: PersonPresence): string => {
    const inRoom = roomPeople?.find((each) => each.userId === person.userId);
    if (nodeId && inRoom) {
      const section = sectionOf?.(inRoom.head) ?? null;
      const verb = inRoom.typing ? "Editing" : "Viewing";
      return section ? `${verb} ${section}` : inRoom.typing ? "Editing" : "Viewing";
    }
    if (nodeId && person.nodes.includes(nodeId)) return "Viewing";
    return whereLabel(person, titleOf);
  };

  return (
    <div className="flex flex-col" aria-label="Who's here">
      {nodeId ? (
        <>
          <SectionHead title="In this doc" count={inDoc.length} />
          {inDoc.map((entry) =>
            "agent" in entry ? (
              <AgentRow key={`a:${entry.agent.key}`} agent={entry.agent} working={activity.nodes.has(entry.agent.nodeId)} />
            ) : (
              <PersonRow key={`p:${entry.person.userId}`} person={entry.person} line={entry.person.isMe ? null : lineFor(entry.person)} />
            ),
          )}
        </>
      ) : null}
      {others.length > 0 || !nodeId ? (
        <>
          {nodeId ? <div className="my-1 h-px shrink-0 bg-border" /> : null}
          <SectionHead title={nodeId ? "Elsewhere in the workspace" : "In the workspace"} count={nodeId ? undefined : others.length + (me ? 1 : 0)} muted={Boolean(nodeId)} />
          {others.map((entry) =>
            "agent" in entry ? (
              <AgentRow key={`a:${entry.agent.key}:${entry.agent.nodeId}`} agent={entry.agent} working={activity.nodes.has(entry.agent.nodeId)} title={titleOf(entry.agent.nodeId)} />
            ) : (
              <PersonRow key={`p:${entry.person.userId}`} person={entry.person} line={lineFor(entry.person)} />
            ),
          )}
          {!nodeId && me ? <PersonRow person={me} line={null} /> : null}
          {others.length === 0 && nodeId === null && !me ? <p className="px-2 py-2 text-xs text-muted-foreground">Nobody else is here.</p> : null}
        </>
      ) : null}
    </div>
  );
}

function SectionHead({ title, count, muted }: { title: string; count?: number; muted?: boolean }) {
  return (
    <div className="flex h-8 shrink-0 items-center px-2">
      <span className={cn("flex-1 text-sm", muted ? "text-muted-foreground" : "font-semibold text-foreground")}>{title}</span>
      {count !== undefined ? <span className="text-xs text-muted-foreground tabular-nums">{count}</span> : null}
    </div>
  );
}

function Row({ face, name, line, action }: { face: ReactNode; name: ReactNode; line: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-2.5 rounded-md px-2">
      {face}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-foreground">{name}</span>
        {line ? <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">{line}</span> : null}
      </div>
      {action}
    </div>
  );
}

function PersonRow({ person, line }: { person: PersonPresence; line: string | null }) {
  const session = useLiveSession();
  const follow = useFollow();
  const color = personColor(person.color);
  const target: FollowTarget = { kind: "person", userId: person.userId, name: person.name, color };
  const following = follow.status === "following" && sameTarget(follow.target, target);
  const ownLine =
    person.isMe && follow.status === "following" ? `Following ${firstName(follow.target.name)}` : person.isMe ? null : line;
  return (
    <Row
      face={<Face subject={personSubject(person)} size={28} stale={person.state === "reconnecting"} />}
      name={
        <>
          {person.name}
          {person.isMe ? <span className="text-muted-foreground"> (you)</span> : null}
        </>
      }
      line={ownLine ? <span className="truncate">{ownLine}</span> : null}
      action={person.isMe ? null : <FollowButton following={following} color={pageInk(color)} onFollow={() => session?.startFollowing(target)} onStop={() => session?.stopFollowing("escape")} name={person.name} />}
    />
  );
}

function AgentRow({ agent, working, title }: { agent: AgentPresence; working: boolean; title?: string | null }) {
  const session = useLiveSession();
  const follow = useFollow();
  const target: FollowTarget = { kind: "agent", agentId: agent.agent.id, name: agent.agent.name, userId: agent.userId };
  const following = follow.status === "following" && sameTarget(follow.target, target);
  const label = agentLabel(agent, working, title);
  return (
    <Row
      face={<Face subject={agentSubject(agent)} size={28} />}
      name={agent.agent.name}
      line={
        working ? (
          <>
            <HalftoneSea state="working" size="row" />
            <span className="truncate text-tint-foreground">{label}</span>
          </>
        ) : (
          <span className="truncate">{label}</span>
        )
      }
      action={<FollowButton following={following} color={AGENT_COLOR} onFollow={() => session?.startFollowing(target)} onStop={() => session?.stopFollowing("escape")} name={agent.agent.name} />}
    />
  );
}

function FollowButton({ following, color, onFollow, onStop, name }: { following: boolean; color: string; onFollow: () => void; onStop: () => void; name: string }) {
  if (following) {
    return (
      <Button size="sm" variant="ghost" onClick={onStop} aria-label={`Stop following ${name}`} className="gap-1 pr-2 pl-1.5 hover:opacity-90" style={{ backgroundColor: withAlpha(color, 0.1), color }}>
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3" />
        Following
      </Button>
    );
  }
  return (
    <Button size="sm" variant="outline" onClick={onFollow} aria-label={`Follow ${name}`}>
      Follow
    </Button>
  );
}
