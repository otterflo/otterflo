import chatgptTile from "@/assets/agent-logos/tiles/chatgpt.svg";
import claudeCodeTile from "@/assets/agent-logos/tiles/claude-code.svg";
import claudeDuetTile from "@/assets/agent-logos/tiles/claude-duet.svg";
import claudeTile from "@/assets/agent-logos/tiles/claude.svg";
import codexTile from "@/assets/agent-logos/tiles/codex.svg";
import deepseekTile from "@/assets/agent-logos/tiles/deepseek.svg";
import geminiCliTile from "@/assets/agent-logos/tiles/gemini-cli.svg";
import geminiTile from "@/assets/agent-logos/tiles/gemini.svg";
import githubCopilotTile from "@/assets/agent-logos/tiles/github-copilot.svg";
import grokAppTile from "@/assets/agent-logos/tiles/grok-app.svg";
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
import nanoclawGlyph from "@/assets/agent-logos/glyphs/nanoclaw.png";
import openclawGlyph from "@/assets/agent-logos/glyphs/openclaw.svg";
import opencodeGlyph from "@/assets/agent-logos/glyphs/opencode.svg";
import perplexityComputerGlyph from "@/assets/agent-logos/glyphs/perplexity-computer.svg";
import piGlyph from "@/assets/agent-logos/glyphs/pi.svg";
import replitGlyph from "@/assets/agent-logos/glyphs/replit.svg";
import windsurfGlyph from "@/assets/agent-logos/glyphs/windsurf.svg";

/*
 * Agents' real logos (assets/agent-logos; every mark belongs to its owner), by the name the
 * agents list gives each agent (`logo`: a file name without its extension). Tiles are whole app
 * icons. Glyphs sit on a white tile with a 1px line, except Kiro, whose tile is part of its logo.
 */

export interface AgentLogoSource {
  src: string;
  /** A complete app icon. Otherwise a glyph, drawn on a white tile with a 1px line. */
  tile: boolean;
  /** A glyph's share of its tile, for marks with wide or tall artwork. */
  scale?: number;
}

const tile = (src: string): AgentLogoSource => ({ src, tile: true });
const glyph = (src: string, scale: number): AgentLogoSource => ({ src, tile: false, scale });

const LOGOS = new Map<string, AgentLogoSource>([
  // Agents Otterflo starts on a task.
  ["claude-code", tile(claudeCodeTile)],
  ["codex", tile(codexTile)],
  ["opencode", glyph(opencodeGlyph, 0.6)],
  ["cursor", glyph(cursorGlyph, 0.6)],
  ["gemini-cli", tile(geminiCliTile)],
  ["grok", glyph(grokGlyph, 0.66)],
  ["kiro", tile(kiroGlyph)],
  ["pi", glyph(piGlyph, 0.55)],
  ["muse", glyph(museGlyph, 0.72)],
  ["antigravity", glyph(antigravityGlyph, 0.62)],
  ["fx", glyph(fxGlyph, 0.62)],
  ["github-copilot", tile(githubCopilotTile)],
  // Assistants that work over MCP.
  ["chatgpt", tile(chatgptTile)],
  ["claude", tile(claudeTile)],
  ["gemini", tile(geminiTile)],
  ["grok-app", tile(grokAppTile)],
  ["grok-bot", glyph(grokBotGlyph, 0.66)],
  ["meta-muse", glyph(metaMuseGlyph, 0.72)],
  ["kimi", glyph(kimiGlyph, 0.66)],
  ["deepseek", tile(deepseekTile)],
  ["manus", tile(manusTile)],
  ["perplexity-computer", glyph(perplexityComputerGlyph, 0.66)],
  ["cue", glyph(cueGlyph, 0.66)],
  ["replit", glyph(replitGlyph, 0.62)],
  ["claude-duet", tile(claudeDuetTile)],
  ["openclaw", glyph(openclawGlyph, 0.66)],
  ["hermes-agent", tile(hermesAgentTile)],
  ["nanoclaw", glyph(nanoclawGlyph, 0.8)],
  ["paperclip", tile(paperclipTile)],
  // MCP clients with no agent of their own in the registry yet.
  ["windsurf", glyph(windsurfGlyph, 0.66)],
  ["zed", tile(zedTile)],
]);

/** The logo the agents list names (`logo`), or null for none: the caller draws the plain face. */
export function agentLogo(name: string | null | undefined): AgentLogoSource | null {
  return (name && LOGOS.get(name)) || null;
}

/** Every logo name this app can draw. */
export const AGENT_LOGO_NAMES: readonly string[] = [...LOGOS.keys()];
