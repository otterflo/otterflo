import { useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { toast } from "@otterflo/ui/components/sonner";
import { Download04Icon, HugeiconsIcon, Share01Icon } from "@otterflo/ui/lib/icons";
import { useNarrowBar } from "@/features/files/editor/file-bar";
import { EXPORT_SHORTCUT } from "../export/export-popover";
import type { KindExportFormat } from "./registry";

/*
 * Share for a CAD model and a circuit board, in the row at the top: the address and who can open it, as
 * for a drawing, then the files to make of it.
 */
export function KindShareButton({ formats, link, onExport }: { formats: readonly KindExportFormat[]; /** The address, and who can open it. `close` shuts this box. */ link?: (close: () => void) => ReactNode; onExport?: (format: string) => Promise<void> }) {
  const narrow = useNarrowBar();
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const go = async (format: KindExportFormat) => {
    if (!onExport || busy) return;
    setBusy(format.id);
    try {
      await onExport(format.id);
    } catch (error) {
      toast.error(`Couldn't make the ${format.label}`, { description: error instanceof Error ? error.message : "Try again." });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="secondary" size={narrow ? "icon" : "default"} shortcut={EXPORT_SHORTCUT} aria-label={narrow ? "Share" : undefined} />}>
        <HugeiconsIcon icon={Share01Icon} strokeWidth={1.75} data-icon={narrow ? undefined : "inline-start"} />
        {narrow ? null : "Share"}
      </PopoverTrigger>
      {/* Not its first button: that one's tooltip would take the Escape that closes this. */}
      <PopoverContent ref={popup} initialFocus={popup} align="end" sideOffset={8} className="w-[360px] gap-0 overflow-x-hidden p-0">
        <div className="flex flex-col gap-2 p-3">
          <PopoverTitle className="px-0.5">Share</PopoverTitle>
          {link?.(() => setOpen(false))}
        </div>
        <div className="h-px shrink-0 bg-border" />
        <h3 className="px-3.5 pt-3 pb-1 text-sm font-semibold text-foreground">Export</h3>
        <ul className="flex flex-col px-1 pb-1">
          {formats.map((format) => (
            <li key={format.id}>
              <Button variant="ghost" loading={busy === format.id} disabled={!onExport || (busy !== null && busy !== format.id)} onClick={() => void go(format)} className="h-8 w-full justify-start gap-2 px-2.5 font-normal">
                {busy === format.id ? null : <HugeiconsIcon icon={Download04Icon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />}
                {format.label}
                <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{format.note}</span>
              </Button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
