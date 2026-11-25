import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { HugeiconsIcon, Key01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentDisplayName, type AgentEntry } from "@/lib/agents";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { DatabaseTile } from "@/features/sources/source-bits";
import { providerChip } from "./status";
import type { RunnerServes } from "./types";

/*
 * What a runner serves, drawn the way W99 to W101 draw it: agents by their logos, model keys and
 * databases as chips. The agents list names the harness ids a heartbeat reports.
 */

/** The agents a runner's heartbeat lists, as the agents list has them (an unknown id keeps its id). */
export function useServedAgents(workspaceId: string, harnesses: readonly string[]): AgentEntry[] {
  const list = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  return harnesses.map(
    (id) =>
      list.data?.find((agent) => agent.id === id) ?? {
        id,
        name: id,
        kind: "coding",
        logo: null,
        builtIn: false,
        available: false,
        unavailableReason: null,
        enabled: true,
        personalSignIn: false,
        models: [],
        modelProviders: [],
      },
  );
}

/** A 22 chip with a hairline: a provider, a database. */
export function ServeChip({ icon, children, className }: { icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] max-w-48 shrink-0 items-center gap-1.5 rounded-sm border border-border bg-background px-1.5 text-xs text-foreground",
        className,
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}

export function ProviderChip({ provider }: { provider: string }) {
  return (
    <ServeChip icon={<HugeiconsIcon icon={Key01Icon} strokeWidth={1.75} aria-hidden className="size-3 text-muted-foreground" />}>
      {providerChip(provider)}
    </ServeChip>
  );
}

export function DatabaseChip({ name }: { name: string }) {
  return <ServeChip icon={<DatabaseTile size={16} className="size-3.5 rounded-[3px] [&_svg]:size-[9px]" />}>{name}</ServeChip>;
}

/** Agents as a row of logos, each named on hover and for screen readers. */
export function AgentLogos({ agents, size = 16 }: { agents: readonly AgentEntry[]; size?: number }) {
  if (agents.length === 0) return null;
  return (
    <span className="flex shrink-0 items-center gap-1" role="list" aria-label="Agents">
      {agents.map((agent) => (
        <span key={agent.id} role="listitem" title={agentDisplayName(agent, { list: true })} className="inline-flex">
          <AgentLogo agent={agent} size={size} />
          <span className="sr-only">{agentDisplayName(agent, { list: true })}</span>
        </span>
      ))}
    </span>
  );
}

/** W99's Serves cell: agent logos, a hairline, model keys, then databases on the next line. */
export function ServesSummary({ workspaceId, serves }: { workspaceId: string; serves: RunnerServes }) {
  const agents = useServedAgents(workspaceId, serves.agents);
  const empty = agents.length === 0 && serves.models.length === 0 && serves.sources.length === 0;
  if (empty) return <span className="text-xs text-muted-foreground">Nothing yet: no agent images or model keys</span>;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      <AgentLogos agents={agents} />
      {agents.length > 0 && serves.models.length > 0 ? <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" /> : null}
      {serves.models.map((provider) => (
        <ProviderChip key={provider} provider={provider} />
      ))}
      {serves.sources.length > 0 ? <span className="basis-full" aria-hidden /> : null}
      {serves.sources.map((source) => (
        <DatabaseChip key={source.id} name={source.name} />
      ))}
    </span>
  );
}
