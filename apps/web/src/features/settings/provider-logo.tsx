import { AiChipIcon, HugeiconsIcon, ServerStack01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentLogo } from "@/lib/agents";
import type { ModelProviderKind } from "./api";

/** The board's Anthropic and OpenAI marks are the Claude and ChatGPT tiles; Google's is Gemini's. */
const PROVIDER_LOGO_NAMES: Partial<Record<ModelProviderKind, string>> = {
  anthropic: "claude",
  openai: "chatgpt",
  google: "gemini",
};

/**
 * A model provider's logo, drawn by lib/agents (with its dark-mode hairline). An
 * OpenAI-compatible endpoint is a server; Mistral has no mark here yet.
 */
export function ProviderLogo({ provider, size = 28 }: { provider: string; size?: 16 | 18 | 20 | 28 }) {
  const logo = PROVIDER_LOGO_NAMES[provider as ModelProviderKind];
  if (logo && agentLogo(logo)) return <AgentLogo agent={{ logo }} size={size} />;
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center border border-border bg-muted text-foreground"
      style={{ width: size, height: size, borderRadius: Math.max(4, Math.round(size * 0.28)) }}
    >
      <HugeiconsIcon
        icon={provider === "openai-compatible" ? ServerStack01Icon : AiChipIcon}
        strokeWidth={1.6}
        className={cn(size === 28 ? "size-4" : "size-3")}
      />
    </span>
  );
}
