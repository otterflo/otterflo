import { useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, MoreHorizontalIcon, SourceCodeIcon, Table01Icon } from "@otterflo/ui/lib/icons";
import { parseDelimited } from "../delimited";
import type { SheetChanges } from "../diff";
import { fileKind } from "../file-kinds";
import type { BodyTrailingProps, FileBodyProps } from "./file-body";
import { isTooBig, tableLimits, type TableLimits } from "./sheet/limits";
import { TableEditor } from "./sheet/table-editor";
import { TableKeysButton } from "./sheet/table-keys";
import { RawText, TooBigBanner } from "./sheet/too-big";
import { SheetView } from "./sheet-view";

/*
 * A CSV or TSV file as a table (W67–W69, W70b): edited in place when the person can write to it,
 * read-only otherwise. Over 50,000 rows or 10 MB it opens read-only with a banner and "Open as
 * text" (W69b). The raw text to edit ("source" mode, "Edit as text" in the ⋯ menu) is the panel's
 * plain text editor. XLSX files stay read-only in the panel's own sheet view.
 */

export function SheetBody({ node, value, onChange, onSaveNow, editable, review, reviewing }: FileBodyProps) {
  const delimiter = fileKind(node.name, node.mediaType) === "tsv" ? "\t" : ",";
  const limits = useMemo(() => tableLimits(value, delimiter), [value, delimiter]);
  const changes = reviewing ? review?.sheet : null;

  if (isTooBig(limits)) return <TooBigSheet value={value} delimiter={delimiter} limits={limits} changes={changes} />;
  if (!editable) return <ReadOnlySheet value={value} delimiter={delimiter} changes={changes} />;
  return <TableEditor name={node.name} value={value} delimiter={delimiter} onChange={onChange} onSaveNow={onSaveNow} changes={changes} />;
}

function ReadOnlySheet({ value, delimiter, changes }: { value: string; delimiter: "," | "\t"; changes?: SheetChanges | null }) {
  const rows = useMemo(() => parseDelimited(value, delimiter), [value, delimiter]);
  return <SheetView rows={rows} changes={changes} />;
}

function TooBigSheet({
  value,
  delimiter,
  limits,
  changes,
}: {
  value: string;
  delimiter: "," | "\t";
  limits: TableLimits;
  changes?: SheetChanges | null;
}) {
  const [asText, setAsText] = useState(false);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TooBigBanner limits={limits} asText={asText} onToggleText={() => setAsText((shown) => !shown)} />
      {asText ? <RawText text={value} /> : <ReadOnlySheet value={value} delimiter={delimiter} changes={changes} />}
    </div>
  );
}

/** The file bar's controls for a CSV or TSV file: the table's keys (W69c) and ⋯ with "Edit as text". */
export function SheetTrailing({ mode, setMode, editable }: BodyTrailingProps) {
  if (!editable) return null;
  return (
    <div className="flex items-center gap-0.5">
      {mode === "rich" ? <TableKeysButton /> : null}
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" />} />}>
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
          </TooltipTrigger>
          <TooltipContent>More</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-44">
          {mode === "rich" ? (
            <DropdownMenuItem onClick={() => setMode("source")}>
              <HugeiconsIcon icon={SourceCodeIcon} strokeWidth={1.5} />
              Edit as text
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => setMode("rich")}>
              <HugeiconsIcon icon={Table01Icon} strokeWidth={1.5} />
              Edit as a table
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
