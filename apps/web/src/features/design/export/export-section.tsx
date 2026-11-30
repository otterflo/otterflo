import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Download04Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { DesignApi } from "../extensions";
import { EXPORT_FORMATS, EXPORT_SCALES, formatLabels, outputSizeLabel, usesScale, type ExportFormat, type ExportScale } from "./files";
import { useExporter } from "./use-export";

/*
 * The inspector's Export section (W105, order 80): the selected artboard as PNG, JPG, SVG or
 * PDF at 1x, 2x or 3x, downloaded. The toolbar's Export (⇧⌘E) does the whole design.
 */

const SECTION_FORMATS = EXPORT_FORMATS.filter((format) => format !== "slides");

export function ExportSection({ api }: { api: DesignApi }) {
  const artboard = api.design.artboards.find((item) => item.id === api.selection.artboard);
  const [format, setFormat] = useState<ExportFormat>("png");
  const [scale, setScale] = useState<ExportScale>(2);
  const exporter = useExporter(api.design);
  if (!artboard) return null;
  const name = artboard.tree.name ?? "Artboard";
  const size = outputSizeLabel([{ width: artboard.tree.width, height: artboard.tree.height }], format, scale);

  return (
    <div className="flex flex-col gap-1.5 border-b border-border px-3 py-2.5">
      <div className="flex h-6 items-center gap-1">
        <span className="flex-1 text-xs font-semibold text-foreground">Export</span>
        <span className="text-2xs text-muted-foreground tabular-nums">{size}</span>
      </div>
      <div className="flex gap-1.5">
        <Select value={format} onValueChange={(value) => setFormat(value as ExportFormat)}>
          <SelectTrigger size="sm" className="flex-1" aria-label="Format">
            <SelectValue>{formatLabels[format]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {SECTION_FORMATS.map((option) => (
              <SelectItem key={option} value={option}>
                {formatLabels[option]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {usesScale(format) ? (
          <Select value={String(scale)} onValueChange={(value) => setScale(Number(value) as ExportScale)}>
            <SelectTrigger size="sm" className="w-16" aria-label="Scale">
              <SelectValue>{`${scale}x`}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {EXPORT_SCALES.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {option}x
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>
      <Button
        variant="outline"
        size="sm"
        className="w-full"
        loading={exporter.pending === "download"}
        onClick={() => void exporter.download({ artboards: [artboard.id], format, scale })}
      >
        <HugeiconsIcon icon={Download04Icon} strokeWidth={1.5} data-icon="inline-start" />
        <span className="truncate">Export {name}</span>
      </Button>
    </div>
  );
}
