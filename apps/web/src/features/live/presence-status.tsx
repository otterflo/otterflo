import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Spinner } from "@otterflo/ui/components/spinner";
import { StatusItem } from "@otterflo/ui/components/status-bar";
import { TinyFaces } from "./faces";
import { useAgentPresence, useLiveSession, useLiveStatus, usePresence } from "./hooks";
import { agentSubject, personSubject } from "./presence-model";
import { WhosHere } from "./whos-here";

/*
 * The status bar's "3 here" (W143): everyone else in the workspace now, people and agents, as
 * tiny faces; it opens who's here. Nothing while you're alone, or while live is off. While live
 * reconnects: a plain spinner, never the sea.
 */

export function LivePresenceStatus() {
  const session = useLiveSession();
  const status = useLiveStatus();
  const presence = usePresence();
  const agents = useAgentPresence();
  if (!session || status === "off" || status === "failed" || status === "stopped" || status === "idle") return null;
  if (status === "reconnecting" || status === "connecting") {
    if (status === "connecting") return null;
    return (
      <StatusItem>
        <Spinner variant="current" className="size-3" aria-hidden />
        Reconnecting…
      </StatusItem>
    );
  }
  const agentFaces = agents.all.filter((agent, index, all) => all.findIndex((each) => each.key === agent.key) === index).map(agentSubject);
  const people = presence.people.filter((person) => !person.isMe);
  const subjects = [...agentFaces, ...people.map(personSubject)];
  if (subjects.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger render={<StatusItem render={<button type="button" aria-label={`${subjects.length} here: who's here`} />} />}>
        <TinyFaces subjects={subjects} size={14} edgeClassName="border-sidebar" showMore={false} />
        {subjects.length} here
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-90">
        <WhosHere nodeId={session.view.node ?? null} />
      </PopoverContent>
    </Popover>
  );
}
