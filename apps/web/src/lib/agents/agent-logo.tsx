import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { cn } from "@otterflo/ui/lib/utils";
import { isBuiltInAgent, type AgentIdentity } from "./agents";
import { agentLogo } from "./logos";

/*
 * An agent's real logo (W21): the app icon as it is, or a glyph on a white tile with a 1px line.
 * Otterflo's own agent is the otter, or the sparkle where blue means agent activity. An agent with
 * no logo here is the sparkle tile. In dark, a hairline keeps near-black icons off the page.
 */

export interface AgentLogoProps {
  /** The agent as the agents list has it: its `logo`, and its id, `kind` or `builtIn`. */
  agent: (AgentIdentity & { logo?: string | null }) | null | undefined;
  /** 16, 18, 20 or 28. */
  size?: number;
  className?: string;
  /** Otterflo's own agent as the otter mark (pickers) or the sparkle (the Inbox, W24). */
  builtInMark?: "otter" | "sparkle";
}

export function AgentLogo({ agent, size = 18, className, builtInMark = "otter" }: AgentLogoProps) {
  const radius = Math.max(4, Math.round(size * 0.28));
  const builtIn = isBuiltInAgent(agent);
  // A tile beside the other agents' tiles; the logo's glyph is for the app's own chrome.
  if (builtIn && builtInMark === "otter") return <OtterMark variant="tile" size={size} className={cn("shrink-0", className)} />;
  const logo = builtIn ? null : agentLogo(agent?.logo);
  if (!logo) {
    return (
      <AgentTile
        aria-hidden
        className={className}
        style={{ width: size, height: size, borderRadius: radius }}
        size={size >= 28 ? "lg" : size >= 22 ? "default" : size >= 18 ? "sm" : "xs"}
      />
    );
  }
  if (logo.tile) {
    return (
      <span aria-hidden className={cn("relative inline-flex shrink-0", className)} style={{ width: size, height: size }}>
        <img src={logo.src} alt="" width={size} height={size} draggable={false} className="size-full object-contain" style={{ borderRadius: radius }} />
        <span className="pointer-events-none absolute inset-0 dark:shadow-[inset_0_0_0_1px_var(--border)]" style={{ borderRadius: radius }} />
      </span>
    );
  }
  const glyph = Math.round(size * (logo.scale ?? 0.62));
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center border border-border bg-white", className)}
      style={{ width: size, height: size, borderRadius: radius }}
    >
      <img src={logo.src} alt="" width={glyph} height={glyph} draggable={false} className="object-contain" style={{ width: glyph, height: glyph }} />
    </span>
  );
}
