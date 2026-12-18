import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { File02Icon, HugeiconsIcon, Menu01Icon, SquareLock02Icon, Table01Icon, TextAlignLeftIcon } from "@otterflo/ui/lib/icons";
import { MAX_TABLE_BYTES, MAX_TABLE_ROWS } from "../../file-kinds";
import { formatSize, type TableLimits } from "./limits";
import { codeMetrics } from "@/lib/platform";

/*
 * Too big to edit (W69b): over 50,000 rows or 10 MB the table opens read-only, with a banner that
 * says which limit it passed, and "Open as text" to read the raw file.
 */

function Limit({ icon, value, limit }: { icon: typeof Menu01Icon; value: string; limit: string }) {
  return (
    <span className="flex h-5.5 items-center gap-1.5 rounded-sm border border-border bg-background pr-2 pl-1.75 text-xs">
      <HugeiconsIcon icon={icon} strokeWidth={2} className="size-3 text-muted-foreground" />
      <span className="font-medium text-foreground">{value}</span>
      <span className="text-muted-foreground">&gt; {limit}</span>
    </span>
  );
}

export function TooBigBanner({ limits, asText, onToggleText }: { limits: TableLimits; asText: boolean; onToggleText: () => void }) {
  return (
    <div role="status" className="flex h-10 shrink-0 items-center gap-2.5 border-t border-border bg-muted pr-2 pl-4">
      <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        Read-only
      </span>
      {limits.tooManyRows ? (
        <Limit icon={Menu01Icon} value={`${limits.rows.toLocaleString("en-US")} rows`} limit={MAX_TABLE_ROWS.toLocaleString("en-US")} />
      ) : null}
      {limits.tooManyBytes ? <Limit icon={File02Icon} value={formatSize(limits.bytes)} limit={formatSize(MAX_TABLE_BYTES)} /> : null}
      <span className="flex-1" />
      <Button variant="outline" size="sm" onClick={onToggleText}>
        <HugeiconsIcon icon={asText ? Table01Icon : TextAlignLeftIcon} strokeWidth={1.75} data-icon="inline-start" />
        {asText ? "Open as table" : "Open as text"}
      </Button>
    </div>
  );
}

const LINE_HEIGHT = codeMetrics().leading;

/** The raw file, read-only, with line numbers. Only the lines in view are drawn. */
export function RawText({ text }: { text: string }) {
  const lines = useMemo(() => text.split(/\r\n|\n|\r/), [text]);
  const ref = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 800 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setViewport({ top: element.scrollTop, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    element.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", update);
    };
  }, []);
  const first = Math.max(0, Math.floor(viewport.top / LINE_HEIGHT) - 20);
  const last = Math.min(lines.length - 1, Math.ceil((viewport.top + viewport.height) / LINE_HEIGHT) + 20);
  const gutter = String(lines.length).length + 3;

  return (
    <div ref={ref} tabIndex={0} aria-label="File text" className="min-h-0 flex-1 overflow-auto pt-2 font-mono text-code outline-none">
      <div className="relative min-w-fit" style={{ height: lines.length * LINE_HEIGHT + 96 }}>
        {Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => {
          const number = first + index;
          return (
            <div key={number} className="absolute left-0 flex min-w-full pr-4" style={{ top: number * LINE_HEIGHT, height: LINE_HEIGHT }}>
              <span aria-hidden className="shrink-0 pr-4 pl-3 text-right text-muted-foreground/70 select-none" style={{ width: `${gutter}ch` }}>
                {number + 1}
              </span>
              <span className="whitespace-pre text-foreground">{lines[number] || " "}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
