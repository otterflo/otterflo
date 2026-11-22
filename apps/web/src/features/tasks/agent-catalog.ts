import chatgptTile from "@/assets/agent-logos/tiles/chatgpt.svg";
import claudeCodeTile from "@/assets/agent-logos/tiles/claude-code.svg";
import claudeDuetTile from "@/assets/agent-logos/tiles/claude-duet.svg";
import claudeTile from "@/assets/agent-logos/tiles/claude.svg";
import codexTile from "@/assets/agent-logos/tiles/codex.svg";
import deepseekTile from "@/assets/agent-logos/tiles/deepseek.svg";
import geminiCliTile from "@/assets/agent-logos/tiles/gemini-cli.svg";
import geminiTile from "@/assets/agent-logos/tiles/gemini.svg";
import githubCopilotTile from "@/assets/agent-logos/tiles/github-copilot.svg";
import hermesAgentTile from "@/assets/agent-logos/tiles/hermes-agent.svg";
import manusTile from "@/assets/agent-logos/tiles/manus.svg";
import paperclipTile from "@/assets/agent-logos/tiles/paperclip.svg";
import zedTile from "@/assets/agent-logos/tiles/zed.svg";
import antigravityGlyph from "@/assets/agent-logos/glyphs/antigravity.svg";
import cueGlyph from "@/assets/agent-logos/glyphs/cue.svg";
import cursorGlyph from "@/assets/agent-logos/glyphs/cursor.svg";
import fxGlyph from "@/assets/agent-logos/glyphs/fx.svg";
import grokBotGlyph from "@/assets/agent-logos/glyphs/grok-bot.svg";
import grokGlyph from "@/assets/agent-logos/glyphs/grok.svg";
import kimiGlyph from "@/assets/agent-logos/glyphs/kimi.svg";
import kiroGlyph from "@/assets/agent-logos/glyphs/kiro.svg";
import metaMuseGlyph from "@/assets/agent-logos/glyphs/meta-muse.svg";
import museGlyph from "@/assets/agent-logos/glyphs/muse.svg";
import openclawGlyph from "@/assets/agent-logos/glyphs/openclaw.svg";
import opencodeGlyph from "@/assets/agent-logos/glyphs/opencode.svg";
import perplexityComputerGlyph from "@/assets/agent-logos/glyphs/perplexity-computer.svg";
import piGlyph from "@/assets/agent-logos/glyphs/pi.svg";
import replitGlyph from "@/assets/agent-logos/glyphs/replit.svg";
import windsurfGlyph from "@/assets/agent-logos/glyphs/windsurf.svg";

/*
 * The agents the picker shows (W21), with their real logos (assets/agent-logos). Which of them
 * this server can run comes from the API (`agent-settings`); this list only names and draws them.
 *
 * - `builtin` and `coding` agents run on the task: Otterflo starts them.
 * - `assistant`s work over MCP: they are assigned, and pick the task up with `next_task` when
 *   they next check in. Their id is the agent id they connect as (`agent:<id>`).
 */

export type AgentKind = "builtin" | "coding" | "assistant";

export interface AgentLogoSource {
  src: string;
  /** A complete app icon. Otherwise a glyph, drawn on a white tile with a 1px line. */
  tile: boolean;
  /** The glyph's share of its tile, for glyphs with wide or tall artwork. */
  scale?: number;
}

export interface CatalogAgent {
  id: string;
  name: string;
  kind: AgentKind;
  /** Null for the built-in agent (the otter mark) and for agents without a logo here. */
  logo: AgentLogoSource | null;
  /** Shown behind "N more" until the list opens or a search finds it. */
  more?: boolean;
}

const tile = (src: string): AgentLogoSource => ({ src, tile: true });
const glyph = (src: string, scale?: number): AgentLogoSource => ({ src, tile: false, scale });

/** Agents that run on the task, in the picker's order. Ids match packages/agent-registry. */
export const RUNNER_AGENTS: readonly CatalogAgent[] = [
  { id: "otterflo", name: "Otterflo agent", kind: "builtin", logo: null },
  { id: "claude-code", name: "Claude Code", kind: "coding", logo: tile(claudeCodeTile) },
  { id: "codex", name: "Codex", kind: "coding", logo: tile(codexTile) },
  { id: "opencode", name: "OpenCode", kind: "coding", logo: glyph(opencodeGlyph, 0.6) },
  { id: "cursor", name: "Cursor", kind: "coding", logo: glyph(cursorGlyph, 0.6) },
  { id: "gemini", name: "Gemini CLI", kind: "coding", logo: tile(geminiCliTile) },
  { id: "grok", name: "Grok Build", kind: "coding", logo: glyph(grokGlyph, 0.66) },
  // Kiro's tile is part of its logo.
  { id: "kiro", name: "Kiro", kind: "coding", logo: tile(kiroGlyph) },
  { id: "pi", name: "Pi", kind: "coding", logo: glyph(piGlyph, 0.55) },
  { id: "muse-code", name: "Muse Code", kind: "coding", logo: glyph(museGlyph, 0.72) },
  { id: "antigravity", name: "Antigravity", kind: "coding", logo: glyph(antigravityGlyph, 0.62), more: true },
  { id: "fx", name: "fx", kind: "coding", logo: glyph(fxGlyph, 0.62), more: true },
  { id: "github-copilot", name: "GitHub Copilot", kind: "coding", logo: tile(githubCopilotTile), more: true },
  { id: "openclaw", name: "OpenClaw", kind: "coding", logo: glyph(openclawGlyph, 0.66), more: true },
  { id: "hermes-agent", name: "Hermes Agent", kind: "coding", logo: tile(hermesAgentTile), more: true },
];

/** Assistants that work over MCP, in the picker's order. */
export const ASSISTANT_AGENTS: readonly CatalogAgent[] = [
  { id: "chatgpt", name: "ChatGPT", kind: "assistant", logo: tile(chatgptTile) },
  { id: "claude-ai", name: "Claude", kind: "assistant", logo: tile(claudeTile) },
  { id: "gemini-app", name: "Gemini", kind: "assistant", logo: tile(geminiTile) },
  { id: "grok-bot", name: "Grok Bot", kind: "assistant", logo: glyph(grokBotGlyph, 0.66) },
  { id: "meta-muse", name: "Muse", kind: "assistant", logo: glyph(metaMuseGlyph, 0.72) },
  { id: "claude-duet", name: "Claude Duet", kind: "assistant", logo: tile(claudeDuetTile), more: true },
  { id: "deepseek", name: "DeepSeek", kind: "assistant", logo: tile(deepseekTile), more: true },
  { id: "kimi", name: "Kimi", kind: "assistant", logo: glyph(kimiGlyph, 0.66), more: true },
  { id: "manus", name: "Manus", kind: "assistant", logo: tile(manusTile), more: true },
  { id: "perplexity-computer", name: "Perplexity Computer", kind: "assistant", logo: glyph(perplexityComputerGlyph, 0.66), more: true },
  { id: "cue", name: "Cue", kind: "assistant", logo: glyph(cueGlyph, 0.66), more: true },
  { id: "replit-agent", name: "Replit Agent", kind: "assistant", logo: glyph(replitGlyph, 0.62), more: true },
  { id: "windsurf", name: "Windsurf", kind: "assistant", logo: glyph(windsurfGlyph, 0.66), more: true },
  { id: "zed", name: "Zed", kind: "assistant", logo: tile(zedTile), more: true },
  { id: "paperclip", name: "Paperclip", kind: "assistant", logo: tile(paperclipTile), more: true },
];

const BY_ID = new Map<string, CatalogAgent>([...RUNNER_AGENTS, ...ASSISTANT_AGENTS].map((agent) => [agent.id, agent]));

export function catalogAgent(id: string | null | undefined): CatalogAgent | undefined {
  return id ? BY_ID.get(id) : undefined;
}

/**
 * The name to show for an agent: the catalog's, else the API's. The API names unknown MCP
 * clients from their id ("Chatgpt"), so the catalog wins.
 */
export function agentName(id: string | null | undefined, fallback: string): string {
  const agent = catalogAgent(id);
  if (!agent) return fallback;
  return agent.kind === "builtin" ? "Otterflo" : agent.name;
}
