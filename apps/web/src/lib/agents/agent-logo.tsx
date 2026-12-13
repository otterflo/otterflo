import { AgentTile, OtterAgentIcon } from "@otterflo/ui/components/agent-tile";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { cn } from "@otterflo/ui/lib/utils";
import { isBuiltInAgent, type AgentIdentity } from "./agents";
import { agentLogo } from "./logos";

/*
 * An agent's real logo (W21): the app icon as it is, or a glyph on a white tile with a 1px line.
 * Otterflo uses its brand tile in pickers and a white otter on blue for agent activity. An agent with
 * no logo here uses that activity tile. In dark, a hairline keeps near-black icons off the page.
 */

export interface AgentLogoProps {
  /** The agent as the agents list has it: its `logo`, and its id, `kind` or `builtIn`. */
  agent: (AgentIdentity & { logo?: string | null }) | null | undefined;
  /** 16, 18, 20 or 28. */
  size?: number;
  className?: string;
  /** The brand tile in pickers or the blue activity tile (legacy name `sparkle`). */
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

/**
 * An agent's small face beside text, where it marks what the agent changed (First Light, "Chat +
 * CSV": a changed column's header, a sheet's footer): Otterflo's otter in the agent blue, with no
 * tile; another agent's logo (`id` is its logo's name, as runs record it).
 */
export function AgentFace({ agent, size = 16, className }: { agent: { id: string; name?: string } | null | undefined; size?: number; className?: string }) {
  if (!agent || isBuiltInAgent(agent)) return <OtterAgentIcon size={size} className={cn("text-agent-foreground", className)} />;
  return <AgentLogo agent={{ id: agent.id, logo: agent.id }} size={size} builtInMark="sparkle" className={className} />;
}
