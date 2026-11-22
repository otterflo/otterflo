import claudeCodeTile from "@/assets/agent-logos/tiles/claude-code.svg";
import claudeTile from "@/assets/agent-logos/tiles/claude.svg";
import chatgptTile from "@/assets/agent-logos/tiles/chatgpt.svg";
import codexTile from "@/assets/agent-logos/tiles/codex.svg";
import geminiCliTile from "@/assets/agent-logos/tiles/gemini-cli.svg";
import geminiTile from "@/assets/agent-logos/tiles/gemini.svg";
import cursorGlyph from "@/assets/agent-logos/glyphs/cursor.svg";
import grokGlyph from "@/assets/agent-logos/glyphs/grok.svg";
import kiroGlyph from "@/assets/agent-logos/glyphs/kiro.svg";
import opencodeGlyph from "@/assets/agent-logos/glyphs/opencode.svg";
import piGlyph from "@/assets/agent-logos/glyphs/pi.svg";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { AiChipIcon, HugeiconsIcon, ServerStack01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { ModelProviderKind } from "./api";

/*
 * Real logos (assets/agent-logos; each mark belongs to its owner). Tiles are whole app icons;
 * glyphs sit on a white tile with a 1px line, except Kiro, whose tile is part of its logo.
 */

interface Logo {
  src: string;
  tile: boolean;
  /** A glyph's share of its tile. */
  scale?: number;
}

const AGENT_LOGOS: Record<string, Logo> = {
  "claude-code": { src: claudeCodeTile, tile: true },
  codex: { src: codexTile, tile: true },
  opencode: { src: opencodeGlyph, tile: false, scale: 0.6 },
  cursor: { src: cursorGlyph, tile: false, scale: 0.6 },
  gemini: { src: geminiCliTile, tile: true },
  grok: { src: grokGlyph, tile: false, scale: 0.66 },
  kiro: { src: kiroGlyph, tile: true },
  pi: { src: piGlyph, tile: false, scale: 0.55 },
};

/** The board's Anthropic and OpenAI marks are the Claude and ChatGPT tiles; Google's is Gemini's. */
const PROVIDER_LOGOS: Partial<Record<ModelProviderKind, Logo>> = {
  anthropic: { src: claudeTile, tile: true },
  openai: { src: chatgptTile, tile: true },
  google: { src: geminiTile, tile: true },
};

const RADIUS: Record<number, string> = { 16: "rounded-[4px]", 18: "rounded-[5px]", 20: "rounded-[5px]", 28: "rounded-[7px]" };

function LogoImage({ logo, size }: { logo: Logo; size: 16 | 18 | 20 | 28 }) {
  if (logo.tile) {
    return <img src={logo.src} alt="" width={size} height={size} className={cn("shrink-0", RADIUS[size])} />;
  }
  const inner = Math.round(size * (logo.scale ?? 0.6));
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center border border-border bg-white", RADIUS[size])}
      style={{ width: size, height: size }}
    >
      <img src={logo.src} alt="" width={inner} height={inner} />
    </span>
  );
}

/** A grey tile with an icon, for things without a logo of their own. */
function IconTile({ icon, size }: { icon: typeof AiChipIcon; size: 16 | 18 | 20 | 28 }) {
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center border border-border bg-muted text-foreground", RADIUS[size])}
      style={{ width: size, height: size }}
    >
      <HugeiconsIcon icon={icon} strokeWidth={1.6} className={size === 28 ? "size-4" : "size-3"} />
    </span>
  );
}

/** A task agent's logo; the built-in agent is the otter. */
export function AgentLogo({ id, builtIn, size = 20 }: { id: string; builtIn?: boolean; size?: 16 | 18 | 20 | 28 }) {
  if (builtIn || id === "otterflo") return <OtterMark size={size} />;
  const logo = AGENT_LOGOS[id];
  return logo ? <LogoImage logo={logo} size={size} /> : <IconTile icon={AiChipIcon} size={size} />;
}

/** A model provider's logo. An OpenAI-compatible endpoint is a server; Mistral has no mark here yet. */
export function ProviderLogo({ provider, size = 28 }: { provider: string; size?: 16 | 18 | 20 | 28 }) {
  const logo = PROVIDER_LOGOS[provider as ModelProviderKind];
  if (logo) return <LogoImage logo={logo} size={size} />;
  return <IconTile icon={provider === "openai-compatible" ? ServerStack01Icon : AiChipIcon} size={size} />;
}
