import { Link } from "@tanstack/react-router";
import { ItemIcon } from "@/features/icons";
import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { DesignIcon, FileIcon } from "../file-icon";
import { CHIP_MIN, fitChips, ROW_CHIPS, sameFit, unmeasuredFit, type ChipFit } from "./chips";
import type { HomeFile } from "./group";

/*
 * What follows a row's sentence in Since you were here (W139): the files of a row about more than
 * one, as chips that open them, or a comment row's newest comment. Where the row is narrow both cut
 * with an ellipsis, and the time and state columns keep their widths: chips fold into "+N" after
 * the first when they'd get narrower than CHIP_MIN, and go when not even one fits (./chips.ts);
 * the comment steps aside.
 */

const CHIP = "flex h-5 min-w-0 items-center gap-1 rounded-md border border-border bg-muted px-1.5 text-xs text-foreground";

function ChipBody({ file }: { file: HomeFile }) {
  return (
    <>
      <span className="flex size-3 shrink-0 items-center justify-center [&>svg]:size-3">
        <ItemIcon nodeId={file.nodeId} size="xs" className="size-3 text-[10px] leading-3" fallback={file.kind === "design" ? <DesignIcon /> : <FileIcon name={file.name} mediaType={file.mediaType} />} />
      </span>
      <span className={cn("max-w-40 min-w-0 truncate", file.gone && "text-muted-foreground line-through")}>{file.name}</span>
    </>
  );
}

function FileChip({ file, cap, onSeen }: { file: HomeFile; cap: number | null; onSeen: () => void }) {
  const style = cap === null ? undefined : { maxWidth: cap };
  if (file.gone) {
    return (
      <span className={CHIP} style={style}>
        <ChipBody file={file} />
      </span>
    );
  }
  return (
    <Link
      {...at.file({ id: file.nodeId, name: file.name })}
      className={cn(CHIP, "outline-none hover:border-border-focus/60 focus-visible:border-border-focus")}
      style={style}
      onClick={(event) => {
        event.stopPropagation();
        onSeen();
      }}
    >
      <ChipBody file={file} />
    </Link>
  );
}

/** A row's files after its sentence: as many chips as fit, at most ROW_CHIPS, then "+N" for the rest. Measured as it lays out. */
export function RowChips({ files, onSeen }: { files: readonly HomeFile[]; onSeen: () => void }) {
  const area = useRef<HTMLSpanElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<ChipFit>(() => unmeasuredFit(files.length));

  useLayoutEffect(() => {
    const element = area.current;
    const measure = ruler.current;
    if (!element || !measure) return;
    const update = () => {
      // The ruler holds the whole chips, then the widest "+N" (all but the first chip).
      const widths = [...measure.children].map((child) => child.getBoundingClientRect().width);
      const moreWidth = widths.pop() ?? 0;
      const gap = Number.parseFloat(getComputedStyle(element).columnGap) || 0;
      const next = fitChips({ available: element.getBoundingClientRect().width, widths, total: files.length, moreWidth, gap, minChip: CHIP_MIN });
      setFit((current) => (sameFit(current, next) ? current : next));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    // The chips' own widths change when the font arrives.
    observer.observe(measure);
    return () => observer.disconnect();
  }, [files]);

  return (
    <span ref={area} className="relative flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
      {files.slice(0, fit.shown).map((file) => (
        <FileChip key={file.nodeId} file={file} cap={fit.cap} onSeen={onSeen} />
      ))}
      {fit.shown > 0 && fit.more > 0 ? <span className="shrink-0 text-xs font-medium text-muted-foreground">+{fit.more}</span> : null}
      <span ref={ruler} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 flex w-max items-center gap-1.5">
        {files.slice(0, ROW_CHIPS).map((file) => (
          <span key={file.nodeId} className={CHIP}>
            <ChipBody file={file} />
          </span>
        ))}
        <span className="text-xs font-medium">+{Math.max(1, files.length - 1)}</span>
      </span>
    </span>
  );
}

/** A comment row's newest comment, cut with an ellipsis between its quotes. Below CHIP_MIN (72px, in its container query) it steps aside. */
export function CommentChip({ body }: { body: string }) {
  return (
    <span className="@container/comment flex min-w-0 flex-1">
      <span className="hidden h-5 max-w-full min-w-0 items-center rounded-md border border-border bg-muted px-1.5 text-xs text-muted-foreground @min-[72px]/comment:flex">
        “<span className="min-w-0 truncate">{body}</span>”
      </span>
    </span>
  );
}
