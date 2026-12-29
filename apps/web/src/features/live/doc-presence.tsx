import { useSyncExternalStore } from "react";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, ViewIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AGENT_COLOR } from "@/lib/live/colors";
import { pageInk } from "@/lib/page-ink";
import { FaceStack, MoreFace, type FaceSubject } from "./faces";
import { followLabel, type FollowTarget } from "./follow";
import { useFollow, useLiveSession, useLiveStatus, useNodePresence } from "./hooks";
import type { PageRoom } from "./page-room";
import { agentSubject, personSubject } from "./presence-model";
import { WhosHere } from "./whos-here";

/*
 * The file header's live view (W143, W143b): while following someone, the "Following Sam · Esc"
 * chip in their color; then the faces of everyone on this file (agents first, you last), which
 * open who's here.
 */

const noSubscribe = () => () => {};
const NO_PEOPLE: never[] = [];

export function DocPresence({ nodeId, room }: { nodeId: string; room?: PageRoom | null }) {
  const session = useLiveSession();
  const status = useLiveStatus();
  const follow = useFollow();
  const { people, agents } = useNodePresence(nodeId);
  const roomPeople = useSyncExternalStore(room?.subscribePeople ?? noSubscribe, () => room?.getPeople() ?? NO_PEOPLE);
  const roomPhase = useSyncExternalStore(room?.subscribe ?? noSubscribe, () => room?.getSnapshot().phase ?? null);
  if (!session) return null;

  const subjects: FaceSubject[] = [...agents.map(agentSubject), ...people.map(personSubject)];
  const othersHere = subjects.some((subject) => subject.kind === "agent" || !subject.isMe);
  const stale = status === "reconnecting" || roomPhase === "offline";

  return (
    <>
      {follow.status === "following" ? <FollowChip target={follow.target} onStop={() => session.stopFollowing("escape")} /> : null}
      {othersHere ? (
        <Popover>
          <Tooltip>
            <TooltipTrigger
              render={
                <PopoverTrigger
                  render={<button type="button" aria-label="Who's here" className="flex shrink-0 cursor-default items-center rounded-full outline-none focus-visible:opacity-80" />}
                />
              }
            >
              <FaceStack subjects={subjects} stale={stale} more={(rest) => <MoreFace count={rest.length} />} />
            </TooltipTrigger>
            <TooltipContent>{subjects.map((each) => (each.kind === "person" && each.isMe ? `${each.name} (you)` : each.name)).join(", ")}</TooltipContent>
          </Tooltip>
          <PopoverContent align="end" className="w-90">
            <WhosHere nodeId={nodeId} roomPeople={roomPeople} sectionOf={room ? (head) => room.sectionOf(head) : undefined} />
          </PopoverContent>
        </Popover>
      ) : null}
    </>
  );
}

/** "Following Sam · Esc", filled with their color (agents: the main color); a click or Esc stops. */
export function FollowChip({ target, onStop }: { target: FollowTarget; onStop: () => void }) {
  const person = target.kind === "person" ? target : null;
  return (
    <button
      type="button"
      onClick={onStop}
      aria-label={`Following ${target.name} · Esc to stop`}
      title="Stop following"
      className={cn(
        "flex h-6 shrink-0 cursor-default items-center gap-1.5 rounded-sm px-1 text-sm leading-5 font-medium whitespace-pre outline-none hover:opacity-90 focus-visible:opacity-90",
        person ? "text-white" : "bg-primary text-primary-foreground",
      )}
      style={person ? { backgroundColor: person.color } : undefined}
    >
      <HugeiconsIcon icon={ViewIcon} strokeWidth={1.8} aria-hidden className="size-3.5" />
      {followLabel(target)}
      <Kbd variant="inverse" size="xs">
        Esc
      </Kbd>
    </button>
  );
}

/** The 2px frame around the window in the followed person's color, and what the follow says. */
export function FollowFrame() {
  const follow = useFollow();
  if (follow.status !== "following") return null;
  const color = follow.target.kind === "person" ? pageInk(follow.target.color) : AGENT_COLOR;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-40 border-2" style={{ borderColor: color }}>
      {follow.notice ? (
        <div className="absolute top-12 left-1/2 -translate-x-1/2 rounded-md border border-line-raised bg-popover px-2.5 py-1.5 text-xs text-foreground shadow-popover">{follow.notice}</div>
      ) : null}
    </div>
  );
}
