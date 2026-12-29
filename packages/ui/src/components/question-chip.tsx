import type * as React from "react"
import { cn } from "cn"

import { AgentAvatar } from "@otterflo/ui/components/agent-avatar"
import type { FaceAgent } from "@otterflo/ui/components/face"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"

/**
 * A question an agent has, at the place on a page it is about: beside a line, a row, a layer. It opens the
 * answers, the same ones as in the chat and in the Inbox. A click never answers by itself.
 */
function QuestionChip({
  label,
  onOpen,
  agent = { harness: "otterflo", name: "Otterflo" },
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "children" | "onClick"> & {
  /** The question itself, short: "Move to January 18?". */
  label: string
  onOpen: () => void
  /** Who asks, when it isn't Otterflo. */
  agent?: FaceAgent
}) {
  return (
    <button
      type="button"
      data-slot="question-chip"
      onClick={onOpen}
      onPointerEnter={showCutText}
      className={cn(
        "relative inline-flex min-h-[30px] max-w-full min-w-0 cursor-default items-center gap-1.5 rounded-md bg-chip pr-2.5 pl-1.5 text-left text-sm font-medium text-foreground outline-none select-none hover:bg-secondary-hover focus-visible:bg-secondary-hover active:bg-secondary-hover disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-secondary-hover forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-solid pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-[7px]",
        className
      )}
      {...props}
    >
      <AgentAvatar agent={{ id: agent.harness }} size={18} />
      <span className="sr-only">{agent.name} asks: </span>
      <span {...CUT} className="min-w-0 truncate">
        {label.trim() ? label : "A question"}
      </span>
    </button>
  )
}

export { QuestionChip }
