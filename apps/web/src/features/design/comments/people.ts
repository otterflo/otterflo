import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { agentDisplayName, canStartAgent, isBuiltInAgent, offeredAgents } from "@/lib/agents";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { workspaceAgentsQuery } from "@/features/settings/api";
import type { MentionCandidate, MentionRef } from "./mentions";

/**
 * Who a comment can mention: the workspace's people, and the agents that can start a chat run
 * here (a mention of one asks it to make the change). Also names mentions for display.
 */
export function useMentionables(): { candidates: MentionCandidate[]; nameOf: (ref: MentionRef) => string | null } {
  const { workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id));
  const agents = useQuery(workspaceAgentsQuery(workspace.id));
  return useMemo(() => {
    const startable = offeredAgents(agents.data).filter((agent) => isBuiltInAgent(agent) || canStartAgent(agent));
    const candidates: MentionCandidate[] = [
      ...startable.map((agent) => ({ kind: "agent" as const, id: agent.id, name: agentDisplayName(agent), detail: "Agent" })),
      ...(members.data ?? []).map((member) => ({ kind: "user" as const, id: member.userId, name: member.name, detail: member.email })),
    ];
    const names = new Map<string, string>();
    for (const agent of agents.data ?? []) names.set(`agent:${agent.id}`, agentDisplayName(agent));
    for (const member of members.data ?? []) names.set(`user:${member.userId}`, member.name);
    return { candidates, nameOf: (ref: MentionRef) => names.get(`${ref.kind}:${ref.id}`) ?? null };
  }, [agents.data, members.data]);
}
