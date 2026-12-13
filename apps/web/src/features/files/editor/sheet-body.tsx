import { useMemo, useState } from "react";
import { parseDelimited } from "../delimited";
import type { SheetChanges } from "../diff";
import { fileKind } from "../file-kinds";
import type { FileBodyProps } from "./file-body";
import { isTooBig, tableLimits, type TableLimits } from "./sheet/limits";
import type { SheetReview } from "./sheet/sheet-footer";
import { TableEditor } from "./sheet/table-editor";
import { RawText, TooBigBanner } from "./sheet/too-big";
import { SheetView } from "./sheet-view";

/*
 * A CSV or TSV file as a table (W67–W69, W70b): edited in place when the person can write to it,
 * read-only otherwise. Over 50,000 rows or 10 MB it opens read-only with a banner and "Open as
 * text" (W69b). The raw text to edit ("source" mode: CSV or TSV in the bar's view switch, First
 * Light, "File header (unified)") is the panel's plain text editor. The table's keys are in the
 * bar's ···. XLSX files stay read-only in the panel's own sheet view.
 *
 * An agent's changes show in the table, and the table's footer holds Rewind and Keep for the
 * person the agent worked for (First Light, "Chat + CSV"), in place of the floating Keep bar.
 */

export function SheetBody({ node, value, onChange, onSaveNow, editable, review, reviewing, reviewControls }: FileBodyProps) {
  const delimiter = fileKind(node.name, node.mediaType) === "tsv" ? "\t" : ",";
  const limits = useMemo(() => tableLimits(value, delimiter), [value, delimiter]);
  const changes = reviewing ? review?.sheet : null;
  const footer = sheetReview(review, reviewControls);

  if (isTooBig(limits)) return <TooBigSheet value={value} delimiter={delimiter} limits={limits} changes={changes} review={footer} />;
  if (!editable) return <ReadOnlySheet value={value} delimiter={delimiter} changes={changes} review={footer} />;
  return <TableEditor name={node.name} value={value} delimiter={delimiter} onChange={onChange} onSaveNow={onSaveNow} changes={changes} review={footer} />;
}

/** The footer's part of a review: Keep and Rewind only for the person the agent worked for. */
export function sheetReview(review: FileBodyProps["review"], controls: FileBodyProps["reviewControls"]): SheetReview | null {
  if (!review) return null;
  return { agent: review.changes.agent, count: review.count, controls: review.mine ? controls : null };
}

function ReadOnlySheet({
  value,
  delimiter,
  changes,
  review,
}: {
  value: string;
  delimiter: "," | "\t";
  changes?: SheetChanges | null;
  review?: SheetReview | null;
}) {
  const rows = useMemo(() => parseDelimited(value, delimiter), [value, delimiter]);
  return <SheetView rows={rows} changes={changes} review={review} />;
}

function TooBigSheet({
  value,
  delimiter,
  limits,
  changes,
  review,
}: {
  value: string;
  delimiter: "," | "\t";
  limits: TableLimits;
  changes?: SheetChanges | null;
  review?: SheetReview | null;
}) {
  const [asText, setAsText] = useState(false);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TooBigBanner limits={limits} asText={asText} onToggleText={() => setAsText((shown) => !shown)} />
      {asText ? <RawText text={value} /> : <ReadOnlySheet value={value} delimiter={delimiter} changes={changes} review={review} />}
    </div>
  );
}
