import type { CSSProperties, ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, isBuiltInAgent } from "@/lib/agents";
import { AGENT_COLOR, initialOf } from "@/lib/live/colors";
import { pageInk } from "@/lib/page-ink";

/*
 * Faces in the live view (W143, W143b, W143e). People are circles in their color; Otterflo is the
 * otter's round face with a ring in the main color, and other agents are squares with their logo and
 * that ring. In headers a face is a ring around a gray disc with the initial; below 16px it fills
 * with its color. A stack shows up to 4, else 3 and "+N"; while live reconnects, faces gray out.
 */

export type FaceSubject =
  | { kind: "person"; key: string; name: string; color: string; isMe?: boolean }
  | { kind: "agent"; key: string; name: string; agentId: string };

const STALE = "var(--line-number)";

/** A 24px face for headers and lists: a ring in the person's color, or an agent's in the agent blue. */
export function Face({ subject, stale, size = 24, className, style }: { subject: FaceSubject; stale?: boolean; size?: 24 | 28; className?: string; style?: CSSProperties }) {
  const ring = stale ? STALE : subject.kind === "agent" ? AGENT_COLOR : pageInk(subject.color);
  if (subject.kind === "agent") {
    // The otter's face is round and fills its ring. Another agent's logo is a tile, with a hair of room.
    const otter = isBuiltInAgent({ id: subject.agentId });
    return (
      <span
        aria-hidden
        className={cn("relative inline-flex shrink-0 items-center justify-center bg-background p-px", otter && "rounded-full", className)}
        style={{ width: size, height: size, ...(otter ? {} : { borderRadius: size >= 28 ? 9 : 8 }), ...style }}
      >
        <span className={cn("flex size-full items-center justify-center border-2", otter && "rounded-full")} style={{ borderColor: ring, ...(otter ? {} : { borderRadius: size >= 28 ? 8 : 7 }) }}>
          <span className={cn("inline-flex", stale && "opacity-40 grayscale")}>
            <AgentLogo agent={{ id: subject.agentId, logo: subject.agentId }} size={otter ? size - 6 : size - 8} />
          </span>
        </span>
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn("relative inline-flex shrink-0 items-center justify-center rounded-full bg-background p-px", className)}
      style={{ width: size, height: size, ...style }}
    >
      <span className="flex size-full items-center justify-center rounded-full border-2 p-px" style={{ borderColor: ring }}>
        <span className={cn("flex size-full items-center justify-center rounded-full bg-muted font-semibold text-foreground", size >= 28 ? "text-[11px] leading-[14px]" : "text-[9px] leading-[10px]")}>
          {initialOf(subject.name)}
        </span>
      </span>
    </span>
  );
}

/**
 * A face at 16px or less: filled with its color (a person) or the agent's logo, edged in the surface's
 * color. Below 16px there's no letter on it, so in dark it is the lighter color, which is seen there.
 */
export function TinyFace({ subject, size = 16, stale, edgeClassName = "border-sidebar", style }: { subject: FaceSubject; size?: 14 | 16; stale?: boolean; edgeClassName?: string; style?: CSSProperties }) {
  if (subject.kind === "agent") {
    const otter = isBuiltInAgent({ id: subject.agentId });
    return (
      <span aria-hidden className={cn("relative inline-flex shrink-0 border-[1.5px]", otter ? "rounded-full" : "rounded-[5px]", edgeClassName, stale && "opacity-40 grayscale")} style={{ width: size, height: size, ...style }}>
        <AgentLogo agent={{ id: subject.agentId, logo: subject.agentId }} size={size - 3} className="rounded-[3px]" />
      </span>
    );
  }
  const lettered = size >= 16;
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full border-[1.5px] font-semibold", stale ? "bg-face text-face-foreground" : "text-white", edgeClassName)}
      style={{ width: size, height: size, backgroundColor: stale ? undefined : lettered ? subject.color : pageInk(subject.color), ...style }}
    >
      {lettered ? <span className="text-[8px] leading-[10px]">{initialOf(subject.name)}</span> : null}
    </span>
  );
}

/**
 * Agents first, then people by their last action, you last (W143 note 1). Up to `max` faces, else
 * `max - 1` and "+N"; you are the first to fold into "+N".
 */
export function stackFaces(subjects: readonly FaceSubject[], max = 4): { shown: FaceSubject[]; rest: FaceSubject[] } {
  const agents = subjects.filter((each) => each.kind === "agent");
  const people = subjects.filter((each) => each.kind === "person" && !each.isMe);
  const me = subjects.filter((each) => each.kind === "person" && each.isMe);
  const ordered = [...agents, ...people, ...me];
  if (ordered.length <= max) return { shown: ordered, rest: [] };
  const withoutMe = [...agents, ...people];
  const shown = withoutMe.slice(0, max - 1);
  const rest = [...me, ...withoutMe.slice(max - 1)];
  return { shown, rest };
}

/** Overlapping header faces with "+N". */
export function FaceStack({ subjects, stale, max = 4, more }: { subjects: readonly FaceSubject[]; stale?: boolean; max?: number; more?: (rest: FaceSubject[]) => ReactNode }) {
  const { shown, rest } = stackFaces(subjects, max);
  if (shown.length === 0) return null;
  return (
    <span className={cn("flex items-center", stale && "opacity-35")}>
      {shown.map((subject, index) => (
        <Face key={subject.key} subject={subject} stale={stale} style={{ marginLeft: index === 0 ? 0 : -6, zIndex: shown.length - index }} />
      ))}
      {rest.length > 0 ? (
        <span className="relative" style={{ marginLeft: -6 }}>
          {more ? more(rest) : <MoreFace count={rest.length} />}
        </span>
      ) : null}
    </span>
  );
}

export function MoreFace({ count }: { count: number }) {
  return (
    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-background p-px">
      <span className="flex size-full items-center justify-center rounded-full border border-border bg-accent text-[10px] leading-3 font-semibold text-foreground">+{count}</span>
    </span>
  );
}

/** Up to three tiny faces, for Files rows and tabs; a fourth and more become "+N". */
export function TinyFaces({
  subjects,
  size = 16,
  edgeClassName,
  stale,
  max = 3,
  showMore = true,
}: {
  subjects: readonly FaceSubject[];
  size?: 14 | 16;
  edgeClassName?: string;
  stale?: boolean;
  max?: number;
  /** "+N" after the faces; off where a count follows anyway ("5 here"). */
  showMore?: boolean;
}) {
  const { shown, rest } = stackFaces(subjects, max);
  if (shown.length === 0) return null;
  const overlap = size === 14 ? -5 : -6;
  return (
    <span className="flex shrink-0 items-center" aria-label={subjects.map((each) => each.name).join(", ")} role="img">
      {shown.map((subject, index) => (
        <TinyFace key={subject.key} subject={subject} size={size} stale={stale} edgeClassName={edgeClassName} style={{ marginLeft: index === 0 ? 0 : overlap, zIndex: shown.length - index }} />
      ))}
      {rest.length > 0 && showMore ? <span className="pl-0.5 text-2xs leading-3 font-medium text-muted-foreground tabular-nums">+{rest.length}</span> : null}
    </span>
  );
}
