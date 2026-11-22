import claudeCodeTile from "@/assets/agent-logos/tiles/claude-code.svg";
import codexTile from "@/assets/agent-logos/tiles/codex.svg";
import geminiCliTile from "@/assets/agent-logos/tiles/gemini-cli.svg";
import cursorGlyph from "@/assets/agent-logos/glyphs/cursor.svg";
import grokGlyph from "@/assets/agent-logos/glyphs/grok.svg";
import kiroGlyph from "@/assets/agent-logos/glyphs/kiro.svg";
import opencodeGlyph from "@/assets/agent-logos/glyphs/opencode.svg";
import piGlyph from "@/assets/agent-logos/glyphs/pi.svg";
import type { ModelRef } from "./run-types";

/*
 * The agents a chat can talk to: the built-in agent and the coding agents this server runs
 * (agent-settings `enabled`). Agents over MCP can't be started from a chat (docs/architecture.md,
 * "Agents"), so they never appear here. Logos are in assets/agent-logos (see its README).
 */

/**
 * An agent as `GET /v1/workspaces/:id/agents` lists it, or the older `agent-settings.agents`
 * (no `kind`, `available` or `models`). Everything past `enabled` is optional until the newer
 * list lands everywhere.
 */
export interface AgentOption {
  id: string;
  name: string;
  harness?: string;
  builtIn: boolean;
  /** Older servers: whether this server can run it now. Newer: whether the workspace offers it. */
  enabled: boolean;
  kind?: "builtin" | "coding" | "mcp";
  /** False: offered, but can't start right now; `unavailableReason` says why. */
  available?: boolean;
  unavailableReason?: string | null;
  /** The agent runs on the person's own sign-in (their plan) rather than the workspace's keys. */
  personalSignIn?: boolean;
  /** The models the agent can use here. */
  models?: Array<{ id: string; name: string; provider?: string }>;
  /** Provider kinds (`anthropic`, …) the agent's runs can use. */
  modelProviders?: string[];
}

export interface AgentLogo {
  src: string;
  /** A complete app icon. Otherwise a glyph on a white tile with a 1px line. */
  tile: boolean;
  /** The glyph's share of the tile. */
  scale?: number;
}

const tile = (src: string): AgentLogo => ({ src, tile: true });
const glyph = (src: string, scale: number): AgentLogo => ({ src, tile: false, scale });

interface KnownAgent {
  /** The name people know it by, when the registry's is shorter. */
  name?: string;
  logo: AgentLogo | null;
  /**
   * Provider kinds its runs can use, until the API says (`modelProviders`). Undefined: any
   * provider; empty: the agent picks its own model, so the chat offers no model menu.
   */
  providers?: readonly string[];
}

/** Ids match packages/agent-registry. The built-in agent draws the otter mark (logo null). */
const KNOWN: Readonly<Record<string, KnownAgent>> = {
  otterflo: { logo: null },
  "claude-code": { logo: tile(claudeCodeTile), providers: ["anthropic"] },
  codex: { logo: tile(codexTile), providers: ["openai"] },
  opencode: { logo: glyph(opencodeGlyph, 0.6), providers: ["anthropic", "openai", "mistral", "openai-compatible"] },
  cursor: { logo: glyph(cursorGlyph, 0.6), providers: [] },
  gemini: { name: "Gemini CLI", logo: tile(geminiCliTile), providers: [] },
  grok: { name: "Grok Build", logo: glyph(grokGlyph, 0.66), providers: [] },
  // Kiro's tile is part of its logo.
  kiro: { logo: tile(kiroGlyph), providers: [] },
  pi: { logo: glyph(piGlyph, 0.55), providers: [] },
};

export const BUILT_IN_AGENT_ID = "otterflo";

export function agentLogo(agentId: string | null | undefined): AgentLogo | null {
  return (agentId && KNOWN[agentId]?.logo) || null;
}

/**
 * "Claude Code", "Gemini CLI"; the built-in agent is "Otterflo" where it works (chats, the
 * status bar) and "Otterflo agent" in lists of agents (pickers, the Inbox: W21, W24).
 */
export function agentDisplayName(agentId: string | null | undefined, fallback: string, options: { list?: boolean } = {}): string {
  if (agentId === BUILT_IN_AGENT_ID) return options.list ? "Otterflo agent" : "Otterflo";
  return (agentId && KNOWN[agentId]?.name) || fallback || agentId || "Agent";
}

const isBuiltIn = (agent: AgentOption) => agent.builtIn || agent.kind === "builtin";

/**
 * The agents a chat can start: the built-in agent first, then the coding agents. Agents over
 * MCP can't be started from a chat, and agents turned off are left out; ones that can't start
 * right now stay, so the menu can say why (`canStart`).
 */
export function chatAgents(agents: readonly AgentOption[] | undefined): AgentOption[] {
  const offered = (agents ?? []).filter((agent) => agent.kind !== "mcp" && (isBuiltIn(agent) || agent.enabled));
  return [...offered.filter(isBuiltIn), ...offered.filter((agent) => !isBuiltIn(agent))];
}

/** Whether a run can start with this agent now. */
export function canStart(agent: AgentOption): boolean {
  return agent.available !== false;
}

/**
 * The agent the composer uses: the one picked here, else the chat's, else the workspace's
 * default, else the built-in agent, as long as it can start.
 */
export function pickAgent(
  agents: readonly AgentOption[],
  wanted: ReadonlyArray<string | null | undefined>,
): AgentOption | null {
  for (const id of wanted) {
    const agent = id ? agents.find((candidate) => candidate.id === id) : undefined;
    if (agent && canStart(agent)) return agent;
  }
  return agents.find((agent) => agent.id === BUILT_IN_AGENT_ID && canStart(agent)) ?? agents.find(canStart) ?? null;
}

/** A model provider as `GET /v1/workspaces/:id/model-providers` lists it. */
export interface ModelProvider {
  id: string;
  provider: string;
  label: string;
  baseUrl: string | null;
  models: string[];
  isDefault: boolean;
  hasKey: boolean;
  createdAt: string;
}

export interface ModelChoice {
  key: string;
  model: ModelRef;
  label: string;
  /** The provider's label: "Anthropic", "Team proxy". */
  detail: string;
}

export const modelKey = (model: ModelRef): string => `${model.provider}/${model.id}`;

/** The provider kinds an agent takes, or undefined for any. */
function providersFor(agent: AgentOption): readonly string[] | undefined {
  if (agent.modelProviders) return agent.modelProviders;
  if (agent.builtIn) return undefined;
  return KNOWN[agent.id]?.providers ?? [];
}

/** Whether the chat offers a model menu for this agent: it takes a model the workspace has. */
export function agentTakesModel(agent: AgentOption): boolean {
  if (agent.models) return agent.models.length > 0;
  const providers = providersFor(agent);
  return providers === undefined || providers.length > 0;
}

/** The agent's own model list (newer servers), as choices with their providers. */
function listedModels(agent: AgentOption, providers: readonly ModelProvider[] | undefined): ModelChoice[] {
  const choices: ModelChoice[] = [];
  for (const listed of agent.models ?? []) {
    // "anthropic/claude-opus-5-5", or a model id one of the workspace's providers serves.
    const slash = listed.id.indexOf("/");
    const owner = (providers ?? []).find((provider) => provider.models.includes(listed.id));
    const provider = listed.provider ?? (slash > 0 ? listed.id.slice(0, slash) : (owner?.provider ?? agent.modelProviders?.[0]));
    if (!provider) continue;
    const id = slash > 0 && !listed.provider ? listed.id.slice(slash + 1) : listed.id;
    const model = { provider, id };
    choices.push({ key: modelKey(model), model, label: listed.name || modelLabel(id), detail: owner?.label ?? "" });
  }
  return choices;
}

/**
 * The models an agent can use here: the agent's own list when the server sends one, else the
 * workspace's providers filtered to the kinds the agent takes. The default model comes first.
 */
export function modelChoices(
  agent: AgentOption | null,
  providers: readonly ModelProvider[] | undefined,
  defaultModel: ModelRef | null | undefined,
): ModelChoice[] {
  if (!agent || !agentTakesModel(agent)) return [];
  if (agent.models) return defaultFirst(listedModels(agent, providers), defaultModel);
  const allowed = providersFor(agent);
  const fits = (provider: ModelProvider) =>
    allowed === undefined || allowed.includes(provider.provider) || allowed.includes(provider.id);
  const choices: ModelChoice[] = [];
  const seen = new Set<string>();
  for (const provider of providers ?? []) {
    if (!fits(provider)) continue;
    for (const id of provider.models) {
      const model = { provider: provider.provider, id };
      const key = modelKey(model);
      if (seen.has(key)) continue;
      seen.add(key);
      choices.push({ key, model, label: modelLabel(id), detail: provider.label });
    }
  }
  return defaultFirst(choices, defaultModel);
}

function defaultFirst(choices: ModelChoice[], defaultModel: ModelRef | null | undefined): ModelChoice[] {
  if (!defaultModel) return choices;
  const index = choices.findIndex((choice) => choice.key === modelKey(defaultModel));
  if (index > 0) choices.unshift(...choices.splice(index, 1));
  return choices;
}

/** "claude-opus-5-5" → "Opus 5.5", "gpt-6.2-sol" → "GPT-6.2 Sol", others as they are. */
export function modelLabel(id: string): string {
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(id);
  if (claude) return `${capitalize(claude[1]!)} ${claude[2]}.${claude[3]}`;
  const gpt = /^gpt-([\d.]+)(?:-([a-z]+))?$/.exec(id);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${capitalize(gpt[2])}` : ""}`;
  if (/^(gemini|mistral)-/.test(id)) {
    return id
      .split("-")
      .map((part) => (/^\d/.test(part) ? part : capitalize(part)))
      .join(" ");
  }
  return id;
}

function capitalize(word: string): string {
  return word ? word[0]!.toUpperCase() + word.slice(1) : word;
}
