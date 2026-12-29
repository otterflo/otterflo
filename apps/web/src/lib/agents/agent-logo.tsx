import { AgentAvatar } from "@otterflo/ui/components/agent-avatar";
import { OtterFace } from "@otterflo/ui/components/otter-face";
import { cn } from "@otterflo/ui/lib/utils";
import { isBuiltInAgent, type AgentIdentity } from "./agents";
import { agentLogo } from "./logos";

/*
 * An agent's real logo (W21): the app icon as it is, or a glyph on a white tile with a 1px line.
 * Otterflo's own agent has the otter's face, and an agent with no logo here the plain face every
 * other agent shares. In dark, a hairline keeps near-black icons off the page.
 */

export interface AgentLogoProps {
  /** The agent as the agents list has it: its `logo`, and its id, `kind` or `builtIn`. */
  agent: (AgentIdentity & { logo?: string | null }) | null | undefined;
  /** 16, 18, 20 or 28. */
  size?: number;
  className?: string;
}

export function AgentLogo({ agent, size = 18, className }: AgentLogoProps) {
  if (isBuiltInAgent(agent)) return <OtterFace size={size} className={className} />;
  const logo = agentLogo(agent?.logo);
  if (!logo) return <AgentAvatar size={size} className={className} />;
  const radius = Math.max(4, Math.round(size * 0.28));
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
 * CSV": a changed column's header, a sheet's footer): the otter's face, or another agent's logo
 * (`id` is its logo's name, as runs record it).
 */
export function AgentFace({ agent, size = 16, className }: { agent: { id: string; name?: string } | null | undefined; size?: number; className?: string }) {
  return <AgentLogo agent={agent ? { id: agent.id, logo: agent.id } : null} size={size} className={className} />;
}
