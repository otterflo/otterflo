import type * as React from "react"
import { cn } from "cn"
import { ColorIcon } from "@otterflo/ui/components/color-icon"
import { OtterFace } from "@otterflo/ui/components/otter-face"

/** The id of Otterflo's own agent, as runs and tasks record it. */
const OTTERFLO = "otterflo"

/**
 * An agent where people have their picture. Otterflo's own has the otter's face. Any other agent,
 * and agents in general (no `agent`), have one plain face, so that nobody takes them for Otterflo.
 * An agent whose own logo shows has the web app's `AgentLogo`.
 */
function AgentAvatar({
  agent,
  size = 20,
  muted = false,
  label,
  className,
  ...props
}: Omit<React.ComponentProps<"svg">, "children" | "name"> & {
  agent?: { id?: string | null } | null
  /** The side in pixels: 16, 20 or 24 in rows, 28 beside a message. */
  size?: number
  /** For a stopped or past run. */
  muted?: boolean
  /** The agent's name, for screen readers; decorative when left out. */
  label?: string
}) {
  const shared = { size, label, "data-agent-avatar": "", className: cn(muted && "opacity-60 grayscale", className), ...props }
  return agent?.id === OTTERFLO ? <OtterFace {...shared} /> : <ColorIcon name="agent" {...shared} />
}

export { AgentAvatar }
