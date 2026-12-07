import { authorDevice, authorLabel, firstName } from "@/lib/storage/authors";
import { startedByText } from "./words";

/*
 * Activity lines (contracts/agent-swarms.md, "What people see", Activity): "OpenCode, started by
 * Claude Code for Alex Morgan" wherever a change shows who made it, for an agent another agent
 * started. The lead comes from the change's run (./run-leads.ts), or from `lead` where the API
 * worked it out (a task's activity, comments). Plain data.
 */

/** A lead's agent, as a run's `helper.lead.agent` or an activity item's `lead.agent` names it. */
export type LeadAgent = { id: string; name: string };

/**
 * Who made a change, as a file's history and its version line say it: "OpenCode, started by
 * Claude Code for Alex" for an agent another agent started, else as before ("Claude Code for
 * Alex", "Claude Code on Alex's Mac", "Alex Morgan").
 */
export function authorWithLead(author: { name: string; agent?: { id: string; name: string } | null; device?: string | null }, lead: Pick<LeadAgent, "name"> | null | undefined): string {
  if (!author.agent || !lead?.name) return authorLabel(author);
  const device = authorDevice(author);
  return device ? `${author.agent.name} on ${device}, started by ${lead.name}` : startedByText(author.agent.name, lead.name, firstName(author.name));
}

/**
 * The agent of a line that goes on with what it did ("<who> moved it to Done"): "OpenCode", or
 * "OpenCode, started by Claude Code," for an agent another agent started.
 */
export function agentWho(agentName: string, lead: Pick<LeadAgent, "name"> | null | undefined): string {
  return lead?.name ? `${agentName}, started by ${lead.name},` : agentName;
}

/** A run another run started, as its task's activity says its start: "Claude Code started OpenCode for Alex". */
export function leadStartLine(lead: Pick<LeadAgent, "name">, agentName: string, person: string): { who: string; text: string } {
  return { who: lead.name, text: `started ${agentName} for ${firstName(person)}` };
}

/** The `lead` an activity item or a comment carries, read defensively. */
export function readLead(value: unknown): LeadAgent | null {
  const lead = value && typeof value === "object" ? (value as { agent?: unknown }).agent : null;
  const agent = lead && typeof lead === "object" ? (lead as { id?: unknown; name?: unknown }) : null;
  return agent && typeof agent.name === "string" && agent.name.trim() ? { id: typeof agent.id === "string" ? agent.id : "", name: agent.name } : null;
}
