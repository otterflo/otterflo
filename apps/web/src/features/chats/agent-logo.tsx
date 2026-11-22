import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { cn } from "@otterflo/ui/lib/utils";
import { agentLogo, BUILT_IN_AGENT_ID } from "./agents";

/*
 * An agent's real logo (W21): the app icon as it is, or a glyph on a white tile with a 1px line.
 * The built-in agent is the otter. Agents with no logo here fall back to the wand tile.
 * Pickers and the Inbox use logos; a chat names its agent with the wand (W04), since orange there
 * means agent activity.
 */
export function AgentLogo({
  agentId,
  size = 18,
  className,
  builtIn = "otter",
}: {
  agentId: string | null | undefined;
  /** 16, 18, 20 or 28. */
  size?: number;
  className?: string;
  /** The built-in agent as the otter mark (pickers) or the wand (the Inbox, W24). */
  builtIn?: "otter" | "wand";
}) {
  const radius = Math.max(4, Math.round(size * 0.28));
  if (agentId === BUILT_IN_AGENT_ID && builtIn === "otter") return <OtterMark size={size} className={className} />;
  const logo = agentLogo(agentId);
  if (!logo) {
    return (
      <AgentTile
        className={className}
        style={{ width: size, height: size, borderRadius: radius }}
        size={size >= 28 ? "lg" : size >= 22 ? "default" : size >= 18 ? "sm" : "xs"}
      />
    );
  }
  if (logo.tile) {
    return (
      <span className={cn("relative inline-flex shrink-0", className)} style={{ width: size, height: size }} aria-hidden>
        <img src={logo.src} alt="" width={size} height={size} draggable={false} className="size-full" style={{ borderRadius: radius }} />
        {/* In dark, a hairline keeps near-black icons from melting into the page. */}
        <span className="pointer-events-none absolute inset-0 dark:shadow-[inset_0_0_0_1px_var(--border)]" style={{ borderRadius: radius }} />
      </span>
    );
  }
  const glyph = Math.round(size * (logo.scale ?? 0.6));
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center border border-border bg-white", className)}
      style={{ width: size, height: size, borderRadius: radius }}
    >
      <img src={logo.src} alt="" draggable={false} style={{ width: glyph, height: glyph, objectFit: "contain" }} />
    </span>
  );
}
