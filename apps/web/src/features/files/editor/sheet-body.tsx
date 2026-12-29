import { useMemo, useState } from "react";
import { parseDelimited } from "../delimited";
import { fileKind } from "../file-kinds";
import type { FileBodyProps } from "./file-body";
import { isTooBig, tableLimits, type TableLimits } from "./sheet/limits";
import type { SheetChange } from "./sheet/sheet-grid";
import { TableEditor } from "./sheet/table-editor";
import { RawText, TooBigBanner } from "./sheet/too-big";
import { SheetView } from "./sheet-view";
import { useShownChange } from "./use-shown-change";

/*
 * A CSV or TSV file as a table: edited in place when the person can write to it, read-only otherwise.
 * Over 50,000 rows or 10 MB it opens read-only with a banner and "Open as text". The raw text to edit
 * is the panel's plain text editor, and the table's keys are in the bar's ···. XLSX files stay
 * read-only in the panel's own sheet view.
 */

export function SheetBody({ node, value, onChange, onSaveNow, editable }: Pick<FileBodyProps, "node" | "value" | "onChange" | "onSaveNow" | "editable">) {
  const delimiter = fileKind(node.name, node.mediaType) === "tsv" ? "\t" : ",";
  const limits = useMemo(() => tableLimits(value, delimiter), [value, delimiter]);
  const change = useShownChange(node, value);

  if (isTooBig(limits)) return <TooBigSheet value={value} delimiter={delimiter} limits={limits} change={change} />;
  if (!editable) return <ReadOnlySheet value={value} delimiter={delimiter} change={change} />;
  return <TableEditor name={node.name} value={value} delimiter={delimiter} onChange={onChange} onSaveNow={onSaveNow} change={change} />;
}

function ReadOnlySheet({ value, delimiter, change }: { value: string; delimiter: "," | "\t"; change?: SheetChange | null }) {
  const rows = useMemo(() => parseDelimited(value, delimiter), [value, delimiter]);
  return <SheetView rows={rows} change={change} />;
}

function TooBigSheet({ value, delimiter, limits, change }: { value: string; delimiter: "," | "\t"; limits: TableLimits; change?: SheetChange | null }) {
  const [asText, setAsText] = useState(false);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TooBigBanner limits={limits} asText={asText} onToggleText={() => setAsText((shown) => !shown)} />
      {asText ? <RawText text={value} /> : <ReadOnlySheet value={value} delimiter={delimiter} change={change} />}
    </div>
  );
}
