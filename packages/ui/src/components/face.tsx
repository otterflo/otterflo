"use client"

import type * as React from "react"
import { cn } from "cn"

import { AgentAvatar } from "@otterflo/ui/components/agent-avatar"
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar"
import { initials } from "@otterflo/ui/lib/tasks"

const SIZES = {
  14: ["size-3.5", "text-[7px] tracking-[-0.02em]"],
  20: ["size-5", "text-[9px]"],
  22: ["size-[22px]", "text-[9px]"],
  24: ["size-6", "text-[9px]"],
  26: ["size-[26px]", "text-[10px]"],
  28: ["size-7", "text-[11px]"],
  30: ["size-[30px]", "text-[11px]"],
} as const

/** An agent, by the id its runs have ("codex") and by the name people see. */
type FaceAgent = { harness?: string | null; name: string }

type FaceProps = Omit<React.ComponentProps<typeof Avatar>, "size" | "children"> & { size?: keyof typeof SIZES }

/**
 * A person: their picture, or their initials on gray until it loads and when there is none. With `agent`
 * in place of a name it is an agent, in the same round place: Otterflo's own face, or the one plain face
 * that every other agent has, never a company's logo. Alone it says who it is, aloud and in a tooltip;
 * beside the name pass `aria-hidden`.
 */
function Face(props: FaceProps & { agent: FaceAgent }): React.JSX.Element
function Face(props: FaceProps & { name: string; picture?: string | null }): React.JSX.Element
function Face({ name = "", picture, agent, size = 28, className, ...props }: FaceProps & { name?: string; picture?: string | null; agent?: FaceAgent }) {
  const [box, text] = SIZES[size]
  const who = (agent?.name ?? name).trim() || "No name"
  const named = !props["aria-hidden"]
  return (
    <Avatar role={named ? "img" : undefined} aria-label={named ? who : undefined} title={named ? who : undefined} className={cn(box, className)} {...props}>
      {agent ? (
        <AgentAvatar agent={{ id: agent.harness }} size={size} />
      ) : (
        <>
          {picture ? <AvatarImage src={picture} alt="" /> : null}
          <AvatarFallback aria-hidden className={cn(text, "leading-3")}>
            {initials(name)}
          </AvatarFallback>
        </>
      )}
    </Avatar>
  )
}

export { Face }
export type { FaceAgent }
