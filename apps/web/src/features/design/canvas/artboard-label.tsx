import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Tag } from "@otterflo/ui/components/tag";
import { cn } from "@otterflo/ui/lib/utils";
import type { CSSProperties } from "react";
import type { FrameLoaderPhase } from "../activity/frame-loaders";
import { RenameField } from "../layers/rename-field";

/** How far a name stands over its artboard, in the canvas's pixels. */
export const LABEL_GAP = 8;

/** Narrower than this there is only room for the number and the name. */
const ROOM_FOR_MORE = 96;

/**
 * An artboard's name over its corner, one size at any zoom: its number in the design, its name, then the
 * dots while an agent writes it (they lie still for a moment when it has stopped), or "New". How large it
 * is stands in its tooltip and in the inspector.
 */
export function ArtboardLabel({
  artboard,
  number,
  name,
  selected = false,
  loader = null,
  isNew = false,
  size,
  width,
  people,
  onRenamed,
  className,
  style,
}: {
  artboard: string;
  /** Its place in the design's order, from 1. */
  number?: number;
  name: string;
  selected?: boolean;
  loader?: FrameLoaderPhase | null;
  isNew?: boolean;
  /** The artboard's own, for the tooltip. */
  size?: { width: number; height: number } | null;
  /** How wide the artboard is drawn: the name is never wider. */
  width: number;
  /** Whoever is on this artboard now (the live view): a face each, filled with their color. */
  people?: readonly { key: string; name: string; color: string }[];
  /** Its name is being changed: gets the new one, or null when nothing changes. */
  onRenamed?: (name: string | null) => void;
  className?: string;
  style?: CSSProperties;
}) {
  const roomy = width >= ROOM_FOR_MORE;
  return (
    <div
      data-label-artboard={artboard}
      title={onRenamed ? undefined : size ? `${name} · ${Math.round(size.width)} × ${Math.round(size.height)}` : name}
      className={cn("pointer-events-auto absolute flex h-5 cursor-default items-center gap-1.5 overflow-hidden px-0.5 text-xs whitespace-nowrap", className)}
      style={{ maxWidth: onRenamed ? undefined : width, ...style }}
    >
      {number ? <span className="shrink-0 text-muted-foreground tabular-nums">{number}</span> : null}
      {onRenamed ? (
        // The canvas takes no press in it, or it would pick the artboard and take the keyboard.
        <span onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} className="flex w-48">
          <RenameField initial={name} onDone={onRenamed} />
        </span>
      ) : (
        <span className={cn("min-w-0 truncate font-medium", selected ? "text-primary" : "text-foreground")}>{name}</span>
      )}
      {people && people.length > 0 ? (
        <span className="flex shrink-0 items-center" aria-label={people.map((person) => person.name).join(", ")} role="img">
          {people.slice(0, 3).map((person, index) => (
            <span
              key={person.key}
              aria-hidden
              className="flex size-3.5 items-center justify-center rounded-full border-[1.5px] border-canvas text-[7px] leading-none font-semibold text-white"
              style={{ backgroundColor: person.color, marginLeft: index === 0 ? 0 : -4 }}
            >
              {person.name.trim().charAt(0).toUpperCase()}
            </span>
          ))}
        </span>
      ) : null}
      {loader ? (
        <HalftoneSea
          data-frame-loader={loader}
          state={loader === "working" ? "working" : "done"}
          size="dots"
          label={loader === "working" ? "An agent is designing this" : undefined}
          className={cn("shrink-0 transition-opacity duration-[600ms] motion-reduce:transition-none", loader === "fading" && "opacity-0")}
        />
      ) : isNew && roomy ? (
        <Tag tone="blue" size="row">
          New
        </Tag>
      ) : null}
    </div>
  );
}
