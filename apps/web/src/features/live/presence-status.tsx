import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { StatusIcon } from "@/shell/status-icon";
import { TinyFaces } from "./faces";
import { useAgentPresence, useLiveSession, useLiveStatus, usePresence } from "./hooks";
import { agentSubject, personSubject } from "./presence-model";
import { WhosHere } from "./whos-here";

/*
 * "3 here" (W143), in the side panel's footer (or the activity bar's bottom while the side panel
 * is hidden): everyone else in the workspace now, people and agents, as tiny faces, with the count
 * in the tooltip; it opens who's here. Nothing while you're alone, or while live is off. While
 * live reconnects: a plain spinner, never the sea.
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
      <StatusIcon label="Reconnecting…">
        <Spinner variant="current" className="size-3" aria-hidden />
      </StatusIcon>
    );
  }
  const agentFaces = agents.all.filter((agent, index, all) => all.findIndex((each) => each.key === agent.key) === index).map(agentSubject);
  const people = presence.people.filter((person) => !person.isMe);
  const subjects = [...agentFaces, ...people.map(personSubject)];
  if (subjects.length === 0) return null;
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              aria-label={`${subjects.length} here: who's here`}
              className="flex h-6 shrink-0 items-center rounded-sm px-1 outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent aria-expanded:bg-sidebar-accent"
            />
          }
        >
          <TinyFaces subjects={subjects} size={14} edgeClassName="border-sidebar" showMore={false} />
        </TooltipTrigger>
        <TooltipContent side="top">{subjects.length} here</TooltipContent>
      </Tooltip>
      <PopoverContent side="top" align="end" className="w-90">
        <WhosHere nodeId={session.view.node ?? null} />
      </PopoverContent>
    </Popover>
  );
}
