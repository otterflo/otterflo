/*
 * The one catalog of agents for every screen: the agents list's shape and rules (./agents.ts),
 * their logos by the list's `logo` name (./logos.ts) and the logo component (./agent-logo.tsx).
 */

export { AgentFace, AgentLogo, type AgentLogoProps } from "./agent-logo";
export {
  agentDisplayName,
  BUILT_IN_AGENT_ID,
  canStartAgent,
  isAssistant,
  isBuiltInAgent,
  offeredAgents,
  unavailableText,
  type AgentEntry,
  type AgentIdentity,
  type AgentKind,
  type AgentModel,
  type AgentUnavailableReason,
  type UnavailableText,
} from "./agents";
export { AGENT_LOGO_NAMES, agentLogo, type AgentLogoSource } from "./logos";
