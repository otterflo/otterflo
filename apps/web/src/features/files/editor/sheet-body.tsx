import { useMemo } from "react";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { parseDelimited } from "../delimited";
import { fileKind } from "../file-kinds";
import type { BodyTrailingProps, FileBodyProps } from "./file-body";
import { SheetView } from "./sheet-view";

/*
 * A CSV or TSV file as a table (W67–W69, W70b). Placeholder until the editable table lands:
 * today's read-only sheet. The raw text ("source" mode) is the panel's plain text editor. XLSX
 * files stay read-only in the panel's own sheet view.
 */

export function SheetBody({ node, value, review, reviewing }: FileBodyProps) {
  const delimiter = fileKind(node.name, node.mediaType) === "tsv" ? "\t" : ",";
  const rows = useMemo(() => parseDelimited(value, delimiter), [value, delimiter]);
  return <SheetView rows={rows} changes={reviewing ? review?.sheet : null} />;
}

/** The file bar's control for a CSV or TSV file. */
export function SheetTrailing({ mode, setMode, editable }: BodyTrailingProps) {
  if (!editable) return null;
  return (
    <Tabs value={mode} onValueChange={(value) => setMode(value as BodyTrailingProps["mode"])}>
      <TabsList>
        <TabsTrigger value="rich">Preview</TabsTrigger>
        <TabsTrigger value="source">Edit</TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
